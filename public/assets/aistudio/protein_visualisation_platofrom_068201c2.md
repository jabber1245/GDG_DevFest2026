# Architectural Specification: Web-Based Macromolecular Visualisation, Small Molecule Docking, and Conformational Prediction Platform

An architectural blueprint and technical specification for engineering a browser-native structural biology platform that unifies high-performance macromolecular graphics, desktop-grade model-tree ergonomics modeled after UCSF Chimera and ChimeraX, in-browser WebAssembly molecular docking, and deep equivariant generative prediction of ligand-induced conformational transitions.

---

## 1. Executive System Architecture and Design Vision

Macromolecular structural biology and computer-aided drug design have historically relied on native desktop environments such as UCSF Chimera, ChimeraX, and PyMOL, alongside command-line simulation suites like AutoDock Vina. While desktop software grants deep control over atomic coordinates, spatial selections, and local calculations, its deployment introduces significant friction across distributed research groups, web portals, and educational programs. Users face platform-specific dependency management, graphics driver incompatibilities, and high local administrative barriers.

This specification details the engineering architecture for an integrated web-based structural workbench designed to overcome these bottlenecks. The platform unifies three foundational capabilities into a coherent web application:

1. **Photorealistic, High-Throughput Web Graphics**: Leveraging the open-source Mol* core architecture to stream and render millions of atoms via WebGL2 and WebGPU pipelines, incorporating screen-space ambient occlusion, depth cueing, and publication-ready silhouettes.
2. **UCSF Chimera-Inspired Ergonomics and Model Hierarchy**: Implementing a hierarchical model registry (root models `#0`, sub-models `#0.1`), an expressive spatial selection algebra (`#1/A:1-50@CA`), interactive distance and contact analysis, and rotamer exploration.
3. **Dual-Tier Hybrid Docking and Conformational Prediction**: Integrating browser-local WebAssembly execution of AutoDock Vina via Webina for instant, zero-server-cost rigid and sidechain-flexible docking, coupled with an accelerated generative diffusion pipeline modeled after DynamicBind for predicting ligand-induced receptor backbone and sidechain rearrangements.

### Multi-Tier Architectural Topology

The platform architecture decouples real-time interactive rendering and client-local calculations from heavy generative deep-learning inference. The workload is partitioned across three core tiers:

*   **Client Presentation and Rendering Tier**: Built in TypeScript, this tier runs the Mol* rendering core, executes the scene graph, and applies post-processing shaders directly on the user's graphics processor.
*   **Client Compute and Worker Tier**: Running in background Web Workers with dedicated memory spaces, this tier executes WebAssembly binaries (Webina / AutoDock Vina) and chemoinformatics utilities (RDKit Wasm), ensuring that computationally intensive global search algorithms never block the main rendering thread or compromise viewport responsiveness.
*   **Accelerated Inference Microservice Tier**: A containerized backend microservice built on FastAPI and PyTorch that exposes gRPC endpoints. This tier hosts $SE(3)$-equivariant generative diffusion networks (DynamicBind) and diffusion models (DiffDock) running on GPU clusters, predicting complex structural morphs and returning streaming coordinate trajectories to the client.

---

## 2. Core Macromolecular Graphics and Rendering Subsystem

The visual aesthetics and rendering throughput of macromolecular viewers directly determine their utility for structural discovery. The platform builds upon the modern TypeScript graphics architecture of Mol*, originally established jointly by RCSB PDB and PDBe to unify and advance the capabilities of legacy web viewers such as LiteMol and NGL.

### 2.1 Graphics Pipeline and Instancing

Rendering biological macromolecules that encompass hundreds of thousands to millions of atoms requires minimal draw-call overhead and strict GPU memory management. The graphics subsystem enforces an instancing pipeline using modern WebGL2 with an architectural path to WebGPU.

Instanced geometry primitives form the bedrock of the rendering core. Spheres for space-filling van der Waals representations, cylinders for stick and cartoon tube modes, and triangulated meshes for secondary structure ribbons are generated using instanced buffer arrays. The vertex shader evaluates analytical sphere and cylinder impostors, producing geometrically perfect curvature at the pixel level without incurring excessive polygon tessellation penalties.

Solvent-excluded surfaces (SES) and solvent-accessible surfaces (SAS) are evaluated dynamically using rapid marching-cubes or contouring algorithms operating over three-dimensional Gaussian distance fields. The resulting surface meshes are cached in typed array buffers, allowing real-time transparency blending and electrostatic potential mapping without re-meshing on every frame.

Backbone trajectories ($\mathrm{C}\alpha$ and carbonyl oxygen vectors) are classified in real time into $\alpha$-helices, $\beta$-sheets, and unstructured loops using DSSP-compliant geometric hydrogen-bonding rules. These assignments generate smooth Hermite spline tubes and ribbon meshes that accurately reflect the secondary structure of the macromolecule.

### 2.2 Advanced Shading, Illumination, and Visual Styling

To achieve the publication visual standards popularized by UCSF ChimeraX and offline ray-tracers, the engine applies an integrated suite of post-processing and shading effects:

*   **Screen-Space Ambient Occlusion (SSAO)**: Approximates diffuse self-shadowing across complex structural folds, deep catalytic clefts, and inter-subunit interfaces. SSAO operates over camera-space depth and normal buffers at full or half viewport resolution, utilizing bilateral blur filtering to eliminate noise while preserving sharp geometric edges.
*   **Directional Silhouette Outlines**: Drawing from ChimeraX non-photorealistic rendering modes, edge-detection Sobel filters highlight discontinuities in scene depth and surface normals. This renders crisp black outlines that visually separate foreground secondary structure elements from dense background assemblies.
*   **Depth Cueing and Fog**: Exponential depth fog darkens distal structural elements, focusing visual attention on the active binding pocket while conveying spatial scale.
*   **Physical Material Shading**: Surface shaders support subtle roughness, metallic specular highlights, and subsurface scattering approximations, transforming flat plastic representations into luminous materials suitable for high-resolution figure generation.

---

## 3. Data Ingestion, Parsing, and Hierarchical Model Management

Desktop programs like UCSF Chimera structure all loaded objects into an explicit model hierarchy. The web platform reproduces this organizational paradigm, enabling multi-chain complexes, ensembles, docking poses, and dynamic trajectories to coexist within an organized runtime registry.

### 3.1 Supported File Formats and Network Streaming

The data ingestion pipeline supports high-throughput formats used across modern structural bioinformatics repositories:

| Format | Specification Standard | Engine Parser Strategy | Primary Use Case |
| :--- | :--- | :--- | :--- |
| **BinaryCIF (.bcif)** | wwPDB / IUCr | Typed Array streaming via Mol* | High-speed binary loading of large experimental structures |
| **mmCIF (.cif)** | CIF 1.1 compliant | Streaming token parser (`readcif` derived) | Standard wwPDB archive format containing coordinates and assemblies |
| **PDB (.pdb)** | Legacy PDB format | Fixed-width column parser | Universal legacy structure format |
| **PDBQT (.pdbqt)** | AutoDock / Vina | Partial charge and atom-type parser | Rigid receptor and flexible ligand docking inputs |
| **SDF / MOL** | MDL CTfile standard | Chemoinformatics graph parser | Small molecule 3D conformers with explicit bond topology |
| **SMILES** | OpenSMILES format | In-browser RDKit Wasm parser | 1D string notation for de novo ligand addition |

Direct network streaming endpoints interface with wwPDB and RCSB PDB APIs to fetch structures via standard 4-character PDB identifiers (such as `1HWL`, `3LN1`, or `4LL3`), unpacking BinaryCIF streams directly into client memory buffers without intermediate server-side conversion.

### 3.2 The Hierarchical Model Tree

The model manager organizes loaded entities into a zero-indexed tree structure mirroring UCSF Chimera:

*   **Root Model (`#0`, `#1`, ...)**: Corresponds to a primary imported macromolecular file, such as an experimental crystallographic receptor or an AlphaFold structural model.
*   **Sub-Models (`#0.1`, `#0.2`, ...)**: Represent biological assemblies, alternative NMR conformational states, or ranked docking poses resulting from calculation jobs.
*   **Child Elements**: Chains, residues, and individual atoms maintain strict back-pointers to parent models, enabling coordinated geometric transformations, visibility toggles, and coordinate interpolation.

Each model entry in the runtime store maintains an independent $4 \times 4$ model-to-world transformation matrix. This architecture allows individual components—such as an incoming drug candidate or an adjacent subunit—to be translated, rotated, and docked independently prior to global assembly analysis.

---

## 4. Chimera-Inspired Selection Algebra and Command Interface

UCSF Chimera and ChimeraX owe much of their power to an expressive command language and selection syntax. The platform implements an integrated command terminal at the base of the viewport paired with a recursive-descent query compiler.

### 4.1 Selection Grammar Specification

The selection parser compiles text queries into bitmask filters across the active atom registries. The syntax adheres strictly to the Chimera specification:

$$\text{Query} ::= \text{ModelSpec} \;/\; \text{ChainSpec} \;:\; \text{ResidueSpec} \;@\; \text{AtomSpec} \; [\text{ZoneOperator}]$$

The specific query components operate as follows:

*   **Model Identifiers (`#`)**: `#0`, `#1.1-5` specifies base models or sub-model ranges.
*   **Chain Identifiers (`/`)**: `/A`, `/A,B`, `/!A` selects or excludes designated chains.
*   **Residue Identifiers (`:`)**: `:1-50`, `:LYS,ARG`, `:12@CA` targets residue sequence ranges, amino acid types, or specific backbone points.
*   **Atom Identifiers (`@`)**: `@CA`, `@N,O`, `@H*` selects alpha-carbons, backbone nitrogens/oxygens, or all hydrogens via wildcards.
*   **Boolean Operators**: `&` (intersection), `|` (union), `~` or `!` (negation).
*   **Spatial Proximity Zones (`:<` and `:>`)**: `: < 4.8` selects all atoms within a 4.8 Å spherical radius of the target set.

For example, executing the command:

```text
select #0/A:HIS,CYS & ligand :< 5.0
```

evaluates all histidine and cysteine residues on Chain A of Model #0 situated within 5.0 Å of any bound ligand, dynamically applying visual highlights or ribbon coloring to the selected pocket residues. Similarly, targeted labeling commands like:

```text
label /A:his,lys & ligand :< 4.8
```

allow researchers to instantly identify catalytic basic residues adjacent to an active site.

### 4.2 Interactive Command Set

In addition to point-and-click toolbar icons, the terminal accepts standard Chimera operational commands:

*   `open <pdb_id | file_path>`: Loads a structure from local disk or fetches directly from wwPDB.
*   `color <color_spec> <selection>`: Applies RGB, hex, or property-based color schemes, such as coloring by crystallographic B-factor.
*   `show / hide <selection>`: Toggles display states across atoms, ribbons, or surfaces.
*   `surface <selection>`: Computes and renders solvent-excluded surface patches.
*   `hbonds <selection1> <selection2>`: Calculates and renders hydrogen-bond pseudobonds.
*   `clashes <selection1> <selection2>`: Evaluates steric clashes based on van der Waals overlap criteria.
*   `matchmaker <target_model> <reference_model>`: Executes structural superposition based on sequence alignment.
*   `morph <model_start> <model_end>`: Generates a smooth conformational interpolation trajectory.

---

## 5. Small Molecule Ingestion, Preparation, and Parameterisation

To enable researchers to introduce novel small molecules and screen drug candidates against target proteins, the platform incorporates an automated chemoinformatics ingestion and preparation pipeline.

### 5.1 Ingestion Modalities

The system supports four distinct pathways for small molecule input:

1.  **Direct SMILES String Input**: Users input 1D string representations (such as `CC(=O)Oc1ccccc1C(=O)O` for aspirin).
2.  **PubChem Database Resolution**: Users query by chemical name or Compound ID (CID); the platform fetches the corresponding 3D structure via PubChem REST APIs.
3.  **Local File Upload**: Ingests pre-computed SDF, MOL, or MOL2 files containing explicit 3D atomic coordinates.
4.  **Interactive 2D Sketcher**: An embedded canvas allows drawing chemical structures, emitting SMILES strings directly into the parameterisation queue.

### 5.2 Ligand Preparation Pipeline

Before any docking calculation, the raw chemical structure undergoes automated preparation executed by an in-browser RDKit WebAssembly module:

*   **Salt and Counterion Stripping**: Torsion sampling algorithms fail on multi-component systems; single counterions (such as $\mathrm{Cl}^-$ or $\mathrm{Na}^+$) freeze rotatable bond search routines. The preparation module strips all disconnected components, isolating the largest continuous covalent graph.
*   **Protonation and Tautomer Generation**: Adds missing hydrogen atoms appropriate for physiological pH (7.4), assigning protonation states to carboxylic acids, amines, and aromatic heterocycles.
*   **3D Conformer Generation and Energy Minimisation**: When initialized from 1D SMILES, distance geometry algorithms generate initial 3D conformations, followed by geometry optimisation using the MMFF94 or UFF force field.
*   **Gasteiger Partial Charge Assignment**: Calculates Gasteiger-Marsili empirical atomic partial charges required for electrostatic energy evaluation in docking scoring functions.
*   **PDBQT Generation**: Identifies rotatable dihedral bonds, defines the rigid root core, and formats output strings into PDBQT format containing atom types, partial charges, and torsional tree definitions.

---

## 6. Hybrid Molecular Docking Architecture

Predicting the bound orientation and non-covalent affinity between a small molecule and a macromolecular target requires evaluating conformational degrees of freedom across translational, rotational, and torsional space. The platform utilizes a dual-tier hybrid docking architecture balancing client-side autonomy with accelerated deep-learning inference.

### 6.1 Physical Foundations of Molecular Recognition

Molecular docking algorithms model non-covalent interactions that govern biological recognition. These non-covalent interactions—encompassing hydrogen bonds, ionic bonds, van der Waals forces, and hydrophobic contacts—range from 1 to 5 kcal/mol in isolation. However, their cumulative effect across a complementary interface produces highly stable and specific associations.

Docking methodologies generally follow three theoretical recognition models:

*   **Lock-and-Key Model**: Formulated by Emil Fischer, this model treats both receptor and ligand as rigid bodies. While computationally efficient, it neglects the physiological reality of structural dynamics.
*   **Induced-Fit Model**: Formulated by Daniel Koshland, this model accounts for conformational changes in the protein that arise during binding to accommodate the ligand with optimal amino acid arrangements.
*   **Conformational Selection Model**: Assumes that proteins in solution exist as an equilibrium ensemble of conformational substates. Ligands selectively bind to the most complementary substate, shifting the equilibrium toward the bound state.

To capture these mechanisms without computational gridlock, the platform distributes calculation modes across two complementary tiers.

### 6.2 Tier 1: Client-Side Browser Docking via Webina (WebAssembly)

For routine docking workflows, virtual screening of small compound sets, and instructional use, docking runs entirely inside the client's browser, eliminating remote server queuing and data privacy concerns.

Webina compiles the C++ codebase of AutoDock Vina into WebAssembly using Emscripten, producing a compact binary of approximately 1.1 MB. Docking calculations run inside background Web Workers communicating via `SharedArrayBuffer` objects, ensuring the user interface remains at 60 FPS while background threads perform stochastic global optimization.

Users define the docking pocket using an interactive 3D translucent box widget with directional gizmo handles. Alternatively, the platform automatically centers the box on co-crystallized ligands or specified residues (such as `center #0/A:54`).

The optimization engine employs the iterated local search global optimizer, combining Metropolis Monte Carlo acceptance criteria with Broyden-Fletcher-Goldfarb-Shanno (BFGS) quasi-Newton gradient minimization. The empirical AutoDock Vina scoring function evaluates binding free energy as a sum of intermolecular and intramolecular contributions:

$$\Delta G_{\text{bind}} = \sum_{i < j} f(r_{ij}) + w_{\text{rot}} N_{\text{rot}}$$

where $f(r_{ij})$ accounts for steric interactions, hydrogen bonding, and hydrophobic contacts across atom pairs separated by distance $r_{ij}$, and $w_{\text{rot}} N_{\text{rot}}$ penalizes the entropic loss associated with freezing $N_{\text{rot}}$ rotatable bonds upon binding.

Empirical benchmarks confirm the scientific fidelity of this in-browser execution:

| Target Complex | Target Protein Class | Bound Clinical Ligand | Webina Pose RMSD | Webina Affinity Score | Native Vina RMSD | Native Vina Affinity | Webina Execution Time |
| :--- | :--- | :--- | :--- | :--- | :--- | :--- | :--- |
| **1HWL** | HMG-CoA reductase | Rosuvastatin | $0.8 \text{ \AA}$ | $-8.1 \text{ kcal/mol}$ | $0.8 \text{ \AA}$ | $-8.1 \text{ kcal/mol}$ | $63.0 \text{ s}$ |
| **2P16** | Factor Xa | Apixaban | $1.3 \text{ \AA}$ | $-10.1 \text{ kcal/mol}$ | $1.3 \text{ \AA}$ | $-10.1 \text{ kcal/mol}$ | $18.6 \text{ s}$ |
| **3LN1** | COX-2 | Celecoxib | $0.6 \text{ \AA}$ | $-12.0 \text{ kcal/mol}$ | $0.6 \text{ \AA}$ | $-12.0 \text{ kcal/mol}$ | $14.7 \text{ s}$ |
| **4LL3** | HIV-1 protease | Darunavir | $2.3 \text{ \AA}$ | $-9.8 \text{ kcal/mol}$ | $2.3 \text{ \AA}$ | $-9.9 \text{ kcal/mol}$ | $60.2 \text{ s}$ |
| **4TZ4** | Cereblon | S-lenalidomide | $2.3 \text{ \AA}$ | $-6.5 \text{ kcal/mol}$ | $2.3 \text{ \AA}$ | $-6.5 \text{ kcal/mol}$ | $6.4 \text{ s}$ |

Across these diverse benchmarks, Webina reproduces native AutoDock Vina 1.1.2 binding scores identically or within 0.1 kcal/mol, with docked poses deviating by an average of only 0.07 Å (maximum 0.21 Å). Execution time in the browser averages 1.75 times that of compiled native code, providing desktop-grade accuracy without software installation.

### 6.3 Tier 2: Remote Generative Diffusion via DynamicBind

While AutoDock Vina excels at docking ligands into rigid pockets with optional local sidechain rotamers, it cannot accommodate large-scale protein conformational rearrangements, domain hinges, or cryptic pocket openings. For these scenarios, the platform routes jobs to a GPU-accelerated backend running DynamicBind.

DynamicBind unifies ligand pose prediction with receptor conformation generation using an $SE(3)$-equivariant diffusion framework. By respecting 3D rotational and translational symmetries, the network learns a smooth energy landscape that promotes transitions between unbound apo states (including AlphaFold models) and ligand-specific holo conformations.

To maintain computational efficiency during diffusion iterations, protein residues are represented as coarse-grained nodes defined by backbone coordinates ($\mathrm{C}\alpha, \mathrm{N}, \mathrm{C}$) and side-chain dihedral angles ($\chi_1, \chi_2, \chi_3, \chi_4$). Full all-atom coordinates are reconstructed analytically prior to client transmission.

The inference process operates across 20 discrete denoising steps with progressively diminishing structural perturbations. The model simultaneously predicts ligand translation, rotation, and torsional angles, alongside receptor backbone shifts and sidechain $\chi$ rotations. Results stream back to the web client via compressed protocol buffers, delivering both the predicted docked ligand coordinates and the adjusted holo-conformation protein model.

---

## 7. Conformational Dynamics and Induced-Fit Structural Prediction

A critical differentiator of this platform is its ability not merely to display static docked structures, but to simulate and visualize the dynamic path of conformational adjustment.

### 7.1 Mechanics of Induced-Fit Prediction

Unbound crystal structures or AlphaFold predictions frequently display closed or suboptimal binding pockets. In benchmark studies, DynamicBind accommodates large protein conformational changes, including kinase DFG-in to DFG-out activation loop movements and cryptic pocket expansions, recovering bound conformations even when initial pocket root-mean-square deviations relative to the bound state exceed 5.0 Å.

The pipeline executes through a sequence of discrete stages:

1.  **Apo Input Ingestion**: The system loads an unbound crystallographic structure or AlphaFold prediction, stripping non-standard residues and waters.
2.  **Equivariant Tensor Evaluation**: The coarse-grained representation feeds into tensor products of irreducible representations, evaluating multi-body spatial interactions.
3.  **Denoising Schedule Execution**: Over 20 diffusion steps, the network progressively refines the complex geometry, transitioning the binding cavity from its closed apo state to an expanded holo state.
4.  **All-Atom Reconstruction**: High-resolution sidechain rotamers are reconstructed and refined against the predicted $\chi$ dihedral angles.

### 7.2 Trajectory Morphing and Real-Time Playback

To convey the biophysical reality of binding, the web platform features an in-browser trajectory morphing engine modeled after the UCSF Chimera morphing tool:

*   **Coordinate Interpolation**: Generates intermediate conformational frames between the initial apo structure and the final docked holo complex. The interpolation uses internal coordinate splines (bond lengths, bond angles, and proper dihedrals) rather than naive Cartesian linear interpolation, preventing unphysical bond stretching and steric overlaps.
*   **Interactive Playback Controls**: Users navigate the transition using a timeline slider, play/pause controls, loop toggles, and playback speed adjustments.
*   **Dynamic Contact Trajectories**: As the trajectory animates, hydrogen-bonding networks, salt bridges, and steric clashes are updated on each frame, visually demonstrating how specific sidechains rotate to accommodate the incoming drug molecule.

---

## 8. Interaction Analysis, Clash Scoring, and Scientific Validation

Accurate evaluation of docking poses requires rigorous physicochemical and geometric validation tools accessible directly within the viewport.

### 8.1 Non-Covalent Interaction Metrics

The platform implements automated geometric calculators to identify and display non-covalent interaction networks:

*   **Hydrogen Bonds and Salt Bridges**: Evaluates donor-acceptor distances ($d \le 3.5 \text{ \AA}$) and donor-hydrogen-acceptor angles ($\theta \ge 120^\circ$). H-bonds render as dashed pseudobonds colored by strength, with interactive length histograms updating in real time.
*   **Steric Clashes and Van der Waals Contacts**: Evaluates interatomic overlap relative to standard van der Waals radii:

$$\text{Overlap}_{ij} = r_{\text{vdW}, i} + r_{\text{vdW}, j} - d_{ij}$$

Overlaps exceeding 0.6 Å are classified as severe steric clashes and rendered with collision markers, enabling rapid detection of unphysical docking poses.
*   **Buried Surface Area**: Calculates solvent-accessible surface area (SASA) before and after complex formation, computing buried surface area ($b\text{SASA}$) as an index of hydrophobic driving force.

### 8.2 Scoring Functions and Confidence Metrics

The platform provides multi-parametric evaluation metrics across both docking tiers:

| Metric | Origin / Framework | Mathematical Formulation / Scale | Interpretation Thresholds |
| :--- | :--- | :--- | :--- |
| **Vina Binding Affinity** | AutoDock Vina (Wasm) | Free energy of binding: $\Delta G$ in $\text{kcal/mol}$ | $\Delta G < -8.0 \text{ kcal/mol}$: Strong binding<br>$\Delta G > -5.0 \text{ kcal/mol}$: Weak / inactive |
| **Predicted Affinity ($pK_d$)** | DynamicBind / PDBbind | $pK_d = -\log_{10}(K_d)$ where $K_d$ is dissociation constant | $pK_d > 8$: High affinity ($K_d < 10 \text{ nM}$)<br>$pK_d = 6\text{--}8$: Moderate ($10\text{--}1000 \text{ nM}$)<br>$pK_d < 6$: Low ($K_d > 1 \text{ }\mu\text{M}$) |
| **Conformational Confidence ($lDDT$)** | Local Distance Difference Test | Scale: $0.0 \text{ to } 1.0$ measuring local pocket preservation | $lDDT > 0.7$: High confidence<br>$lDDT = 0.5\text{--}0.7$: Moderate confidence<br>$lDDT < 0.5$: Low confidence |
| **Pose RMSD Benchmark** | Crystallographic comparison | Root-mean-square deviation of ligand heavy atoms in $\text{\AA}$ | $\text{RMSD} < 2.0 \text{ \AA}$: Near-native pose (33% benchmark success)<br>$\text{RMSD} < 5.0 \text{ \AA}$: Plausible binding mode (65% benchmark success) |

---

## 9. Frontend Component Layout and UI/UX Ergonomics

The application user interface adheres to a modular, high-density layout inspired by UCSF ChimeraX, structured into five primary functional panels.

### 9.1 Viewport and Canvas Controls

The main 3D viewport occupies the central workspace, hosting the Mol* WebGL2/WebGPU rendering canvas. Standard interaction modes ensure fluid spatial inspection:

*   **Orbit, Pan, and Zoom Gestures**: Left-click drag orbits the camera around the active pivot point; middle-click (or right-click drag) translates the camera in the screen plane; mouse wheel scrolling performs smooth zoom scaling.
*   **Pivot Point Picking**: Right-clicking any atom centers the view and establishes a new rotational pivot point, facilitating inspection of deep active sites.
*   **HUD Hover Tooltips**: Hovering the cursor over any atom displays an instantaneous badge showing model, chain, residue name, sequence number, and atom identifier (e.g., `#0 / Chain A / HIS 57 / ND1`).

### 9.2 Modular Workspace Panels

The surrounding interface provides structured panels for model navigation, job configuration, and numerical output:

*   **Top Ribbon Toolbar**: Provides quick-access action buttons organized into functional tabs: File (open, export), Select (chains, residues, ligands), Representations (cartoon, surface, sticks, spheres), Docking (pocket definition, run), and Tools (measurements, superpositions).
*   **Model Tree Panel**: Positioned in the upper right sidebar, this collapsible tree displays all active models and sub-models (`#0`, `#0.1`, `#1`). Checkboxes control visibility and selection, while context menus allow deleting models, saving session states, or exporting coordinates.
*   **Docking Configuration Panel**: Positioned in the lower right sidebar, this panel houses controls for choosing the docking tier (Client Webina Wasm vs. Server-Side DynamicBind), defining the 3D bounding box dimensions, and specifying flexible receptor sidechains.
*   **Trajectory Playback Controller**: Appears at the bottom of the viewport when multi-model conformations or morph trajectories are active. Includes a scrubbable timeline slider, play/pause controls, loop toggles, and movie export settings.
*   **Command Terminal and Execution Log**: Extends across the base of the window, pairing a single-line command bar for Chimera-style text input with an expandable log panel showing calculation outputs, hydrogen-bond lists, and binding affinities.

---

## 10. End-to-End Implementation Roadmap and Engineering Milestones

Delivering this platform requires a structured, multi-phase engineering trajectory spanning graphics foundations, chemoinformatics pipelines, and distributed compute integration.

| Phase | Milestone Objective | Core Deliverables and Engineering Tasks | Verification Standard |
| :--- | :--- | :--- | :--- |
| **Phase 1** | Foundation & Core Graphics | Integrate Mol* TypeScript runtime within modern web framework; implement WebGL2/WebGPU rendering pipeline, SSAO, silhouettes, and PDB/BinaryCIF streaming. | 60 FPS rendering of structures exceeding 500,000 atoms; BinaryCIF load times under 1 second. |
| **Phase 2** | Chimera Ergonomics & Hierarchy | Construct hierarchical model tree (`#0`, `#0.1`), selection algebra tokenizer and parser, and interactive command terminal. | Passing 100% of standard Chimera selection queries across complex multi-chain assemblies. |
| **Phase 3** | Chemoinformatics & Wasm Docking | Integrate RDKit Wasm for ligand preparation; compile AutoDock Vina to WebAssembly (Webina); implement multithreaded Web Workers and 3D bounding box gizmo. | Client-side docking completion in under 30 seconds for standard drug compounds; identical pose recovery to native Vina within 0.2 Å. |
| **Phase 4** | Equivariant Conformational Service | Stand up high-throughput FastAPI/PyTorch microservice hosting DynamicBind; configure gRPC streaming payload pipeline for holo conformation prediction. | Successful apo-to-holo prediction recovering cryptic pocket opening and kinase DFG-in/out transitions. |
| **Phase 5** | Dynamics, Morphing & Validation | Build internal coordinate trajectory interpolation engine; implement real-time H-bond and clash detection; finalize responsive UI and preset themes. | Seamless trajectory playback of induced-fit morphing; automated generation of publication-grade figures. |

By executing against this technical specification, engineering teams can build an accessible, scientifically rigorous macromolecular modeling suite that marries the deep analytical heritage of UCSF Chimera with the responsiveness and accessibility of modern web technologies.
