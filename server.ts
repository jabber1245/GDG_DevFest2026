import 'dotenv/config';
import express from 'express';
import path from 'path';
import { fileURLToPath } from 'url';
import { GoogleGenAI, ThinkingLevel } from '@google/genai';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const app = express();
app.use(express.json({ limit: '4mb' }));

function getGeminiClient(): GoogleGenAI {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) {
    throw new Error('GEMINI_API_KEY is not configured on the server.');
  }
  return new GoogleGenAI({
    apiKey,
    httpOptions: {
      headers: {
        'User-Agent': 'aistudio-build',
      },
    },
  });
}

function extractJsonBlock(text: string): Record<string, unknown> {
  const trimmed = text.trim();
  const fenced = trimmed.match(/```(?:json)?\s*([\s\S]*?)```/i);
  const candidate = fenced ? fenced[1].trim() : trimmed;
  const firstBrace = candidate.indexOf('{');
  const lastBrace = candidate.lastIndexOf('}');
  if (firstBrace >= 0 && lastBrace > firstBrace) {
    return JSON.parse(candidate.slice(firstBrace, lastBrace + 1));
  }
  return JSON.parse(candidate);
}

/**
 * Proxy RCSB PDB downloads so browser clients can fetch any 4-char PDB structure without CORS errors
 */
app.get('/api/pdb/:pdbId', async (req, res) => {
  const raw = String(req.params.pdbId || '').trim().toUpperCase();
  if (!/^[A-Z0-9]{4}$/.test(raw)) {
    res.status(400).json({ error: 'Invalid 4-character PDB identifier.' });
    return;
  }
  try {
    const upstream = await fetch(`https://files.rcsb.org/download/${raw}.pdb`);
    if (!upstream.ok) {
      res.status(upstream.status).json({ error: `RCSB PDB entry "${raw}" not found.` });
      return;
    }
    const text = await upstream.text();
    res.type('text/plain').send(text);
  } catch (err) {
    res.status(502).json({ error: `Failed to reach RCSB PDB: ${(err as Error).message}` });
  }
});

/**
 * Resolve a small molecule by common name, drug name, or PubChem CID.
 * Queries PubChem PUG-REST for canonical SMILES, properties, and 3D SDF conformer.
 * Falls back to Gemini literature resolution for novel/investigational names.
 */
app.post('/api/resolve-molecule', async (req, res) => {
  const query = String(req.body?.query || '').trim();
  if (!query || query.length > 200) {
    res.status(400).json({ error: 'Please provide a valid small molecule name or CID.' });
    return;
  }

  async function tryPubChem(term: string) {
    const isCid = /^\d+$/.test(term);
    const propUrl = isCid
      ? `https://pubchem.ncbi.nlm.nih.gov/rest/pug/compound/cid/${term}/property/CanonicalSMILES,ConnectivitySMILES,IsomericSMILES,MolecularFormula,MolecularWeight,Title/JSON`
      : `https://pubchem.ncbi.nlm.nih.gov/rest/pug/compound/name/${encodeURIComponent(term)}/property/CanonicalSMILES,ConnectivitySMILES,IsomericSMILES,MolecularFormula,MolecularWeight,Title/JSON`;

    const propRes = await fetch(propUrl);
    if (!propRes.ok) return null;
    const propJson = (await propRes.json()) as {
      PropertyTable?: {
        Properties?: Array<{
          CID?: number;
          Title?: string;
          CanonicalSMILES?: string;
          ConnectivitySMILES?: string;
          IsomericSMILES?: string;
          MolecularFormula?: string;
          MolecularWeight?: string | number;
        }>;
      };
    };
    const p = propJson?.PropertyTable?.Properties?.[0];
    if (!p) return null;

    const smiles = p.CanonicalSMILES || p.IsomericSMILES || p.ConnectivitySMILES || '';
    const cid = p.CID;
    let sdf3d: string | null = null;

    if (cid) {
      try {
        const sdfRes = await fetch(
          `https://pubchem.ncbi.nlm.nih.gov/rest/pug/compound/cid/${cid}/SDF?record_type=3d`
        );
        if (sdfRes.ok) {
          const text = await sdfRes.text();
          if (text.includes('V2000') || text.includes('M  END')) {
            sdf3d = text;
          }
        }
      } catch {
        // 3D conformer optional; client chemoinformatics engine can embed 3D from SMILES
      }
    }

    return {
      name: p.Title || term,
      cid,
      smiles,
      formula: p.MolecularFormula || '',
      molecularWeight: Number(p.MolecularWeight) || 0,
      sdf3d,
      source: 'PubChem',
    };
  }

  try {
    const direct = await tryPubChem(query);
    if (direct && (direct.smiles || direct.sdf3d)) {
      res.json(direct);
      return;
    }

    // Fallback: use Gemini with Search Grounding to resolve synonym / investigational compound -> SMILES
    const ai = getGeminiClient();
    const response = await ai.models.generateContent({
      model: 'gemini-4-hydrogen',
      contents: `Identify the chemical compound "${query}". Return ONLY a raw JSON object with keys: "name" (standard chemical/drug name), "smiles" (valid canonical OpenSMILES string), "formula" (molecular formula), "molecularWeight" (number in g/mol). No extra text.`,
      config: {
        tools: [{ googleSearch: {} }],
        thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
      },
    });

    const parsed = extractJsonBlock(response.text || '{}');
    const resolvedName = String(parsed.name || query);
    const resolvedSmiles = String(parsed.smiles || '').trim();

    // Try PubChem once more with the canonical name to get a 3D SDF if available
    if (resolvedName.toLowerCase() !== query.toLowerCase()) {
      const retry = await tryPubChem(resolvedName);
      if (retry && (retry.smiles || retry.sdf3d)) {
        res.json(retry);
        return;
      }
    }

    if (!resolvedSmiles) {
      res.status(404).json({ error: `Could not resolve chemical structure for "${query}".` });
      return;
    }

    res.json({
      name: resolvedName,
      smiles: resolvedSmiles,
      formula: String(parsed.formula || ''),
      molecularWeight: Number(parsed.molecularWeight) || 0,
      sdf3d: null,
      source: 'Literature / Search Resolution',
    });
  } catch (err) {
    const msg = (err as Error).message || 'Failed to resolve small molecule.';
    res.status(500).json({ error: msg });
  }
});

/**
 * Literature-grounded binding pocket & conformational change predictor.
 * Uses Gemini with Google Search grounding to inspect published structural biology
 * literature, PDB crystal structures, and homologous research for the target protein + small molecule.
 */
app.post('/api/predict-binding', async (req, res) => {
  const moleculeName = String(req.body?.moleculeName || '').trim();
  const smiles = String(req.body?.smiles || '').trim();
  const proteinName = String(req.body?.proteinName || '').trim();
  const pdbId = String(req.body?.pdbId || '').trim();
  const availableResidues = Array.isArray(req.body?.availableResidues)
    ? req.body.availableResidues.slice(0, 120)
    : [];

  if (!moleculeName || !proteinName) {
    res.status(400).json({ error: 'Both moleculeName and proteinName are required.' });
    return;
  }

  try {
    const ai = getGeminiClient();
    const residueListText =
      availableResidues.length > 0
        ? availableResidues
            .map(
              (r: { chain: string; resSeq: number; resName: string }) =>
                `${r.chain}:${r.resName}${r.resSeq}`
            )
            .join(', ')
        : 'Not enumerated';

    const prompt = `You are a structural biology and computational medicinal chemistry research engine.
Analyze the binding of small molecule "${moleculeName}" (SMILES: ${smiles || 'unknown'}) to target protein "${proteinName}" (PDB ID: ${pdbId || 'custom'}).

Use Google Search to check published crystallography, cryo-EM, PubMed literature, ChEMBL/DrugBank data, or homologous protein-ligand studies for this compound (or closest structurally related clinical analogs if this exact pair is novel).

The currently loaded 3D receptor model contains these residues (Chain:ResNameResSeq):
${residueListText}

Return ONLY a valid JSON object (no markdown outside JSON) with this exact schema:
{
  "pocketName": "string — concise biochemical name of the predicted binding site/pocket",
  "bindingMechanism": "induced-fit" | "conformational-selection" | "lock-and-key",
  "predictedPocketResidues": [
    {
      "chain": "A",
      "resSeq": 90,
      "resName": "HIS",
      "role": "H-bond donor / catalytic clamp / hydrophobic wall"
    }
  ],
  "literatureResidues": ["canonical literature residue identifiers e.g. HIS 90, ARG 120, TYR 355"],
  "conformationalChange": {
    "type": "pocket-expansion" | "flap-closure" | "loop-hinge" | "sidechain-rotamer",
    "magnitudeAngstroms": 2.4,
    "summary": "2-sentence mechanistic explanation of how the protein backbone/loops and active-site sidechains rearrange upon binding",
    "apoStateDescription": "concise description of unbound apo pocket state",
    "holoStateDescription": "concise description of bound holo state after conformational transition"
  },
  "estimatedAffinityKcal": -9.2,
  "estimatedPKd": 7.6,
  "confidenceLddt": 0.78,
  "evidenceLevel": "Direct experimental structure" | "Homologous analog literature" | "De novo pocket prediction",
  "literatureSummary": "3-4 concise sentences synthesizing published research, co-crystal structures, or similar compound studies supporting this binding mode.",
  "similarCompounds": [
    {
      "name": "Related drug or probe",
      "pdbId": "4-char PDB ID if known or empty string",
      "note": "brief comparison of binding motif"
    }
  ]
}

Important: In "predictedPocketResidues", select 3 to 6 residues that ACTUALLY EXIST in the loaded 3D receptor residue list above (matching chain and resSeq) that best represent the predicted binding cavity so the 3D viewer can highlight and center the pocket accurately.`;

    const response = await ai.models.generateContent({
      model: 'gemini-4-hydrogen',
      contents: prompt,
      config: {
        tools: [{ googleSearch: {} }],
        thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
      },
    });

    const parsed = extractJsonBlock(response.text || '{}');

    // Extract Google Search grounding citations
    const groundingChunks =
      response.candidates?.[0]?.groundingMetadata?.groundingChunks || [];
    const sources: Array<{ title: string; uri: string }> = [];
    const seenUris = new Set<string>();
    for (const chunk of groundingChunks) {
      const web = (chunk as { web?: { uri?: string; title?: string } })?.web;
      if (web?.uri && !seenUris.has(web.uri)) {
        seenUris.add(web.uri);
        sources.push({
          title: web.title || web.uri,
          uri: web.uri,
        });
      }
    }

    res.json({
      ...parsed,
      sources: sources.slice(0, 6),
    });
  } catch (err) {
    const msg = (err as Error).message || 'Binding prediction request failed.';
    res.status(500).json({ error: msg });
  }
});

async function startServer() {
  const port = Number(process.env.PORT) || 3000;
  const isProd = process.env.NODE_ENV === 'production';

  if (!isProd) {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(__dirname, 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  app.listen(port, '0.0.0.0', () => {
    console.log(`StrucBench server running at http://0.0.0.0:${port}`);
  });
}

startServer();
