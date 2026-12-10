# Foldpark

Foldpark turns a protein backbone or a 3D chromosome model into a roller coaster. Follow a chain in the cart, inspect the full track in the park view, or use a compatible WebXR headset.

[Open Foldpark](https://contessotolab.org/foldpark/) · [Contessoto Lab](https://contessotolab.org/#software)

[![First-person view of a pink α-helix loop in myoglobin, seen from the Foldpark cart](gallery/myoglobin-helix-loop.webp)](https://contessotolab.org/foldpark/?pdb=1MBN&cam=cockpit&color=ss&closed=0&theme=aurora&atoms=0&supports=1&smooth=62&loop=165&speed=1&chains=0)

| Green fluorescent protein (1EMA) | Chromosome 1 in A549 |
| --- | --- |
| [![Park view of the GFP track with its β-barrel](gallery/green-fluorescent-protein.webp)](https://contessotolab.org/foldpark/?pdb=1EMA&cam=orbit&color=ss&closed=0&theme=lab&atoms=0&supports=0&smooth=62&loop=145&speed=1&chains=0) | [![Chromosome 1 model colored by chromatin compartment](gallery/a549-chromosome-1.webp)](https://contessotolab.org/foldpark/?chromosome=contessoto-a549-chr1&cam=orbit&closed=0&theme=night&smooth=90&color=ss&atoms=0&supports=0&speed=1&chains=0) |

[Browse the full screenshot gallery, including an ENCODE chromosome ride](gallery/)

## Take a ride

- [Try myoglobin (1MBN, chain A)](https://contessotolab.org/foldpark/?pdb=1MBN&chain=A&cam=cockpit&speed=0.5). Protein helices form loops. The track can be colored by secondary structure.
- [Open the NDB chromosome library](https://contessotolab.org/foldpark/?chromosome). It starts with chromosome 1 from the A549 model of Contessoto et al. (2020).
- [Ride chromosome 1 in an ENCODE endothelial cell model](https://contessotolab.org/foldpark/?encode=ENCFF218DER&trajectory=replica3_chr1&cam=cockpit&speed=0.5&smooth=90&closed=0). The display follows genomic order and reports the interval when the source provides it. The smoothing slider changes the ride geometry. Source beads show the deposited positions.
- Choose a PDB accession or open a local PDB, mmCIF, NDB or CNDB file. Phone rides start at 0.65×. A shared speed setting takes precedence. Press **Space** to pause or resume, **R** to restart, and scroll over the scene to zoom. Local files stay in the browser.
- On a phone, drag to look around or tap **Motion look** and allow motion access if prompted. Hold the phone in a comfortable position as you start, then turn it to look around. You can still drag with motion enabled. Choose **Panel → Camera & Virtual Reality → Reset View** to face forward again.
- To show colleagues a particular protein or chromosome, select the structure, adjust the ride and open **Share**. They can scan its QR code or open the link with the same settings.
- For a slide or poster that opens the Foldpark home screen, use the permanent application QR. [Download PNG](https://contessotolab.org/software/foldpark-qr.png) · [Download SVG](https://contessotolab.org/software/foldpark-qr.svg).

## Run locally

Use a current Node.js LTS version with npm. From the project directory, run the development server.

```sh
npm ci
npm run dev
```

For a static deployment, run `npm run build` and serve the resulting `dist/` directory. ENCODE rides stream the selected conformation from the public source on demand.

Pushing to `main` starts the [publication workflow](https://github.com/contessoto/Foldpark/actions/workflows/pages.yml). After a successful deployment, the lab serves that build at [contessotolab.org/foldpark](https://contessotolab.org/foldpark/).

## Molecular viewers

Under **Visuals & Molecular Export**, download the protein and its track as a script for ChimeraX, VMD or PyMOL. The [myoglobin examples](examples/1MBN) include the coordinates and can run offline.

| Viewer | Load the exported file | Start the ride |
| --- | --- | --- |
| ChimeraX | Open the `.py` file in ChimeraX | `coaster_ride 1` |
| VMD | In the Tcl console, enter `source {path/to/script.tcl}` | `ride_coaster 1` |
| PyMOL | Use **File → Run Script** to open the `.pml` | Press **Play** |

## Data and development credits

Protein entries come from the [Protein Data Bank](https://www.rcsb.org/). UniProt accessions can be used to retrieve a predicted structure from the [AlphaFold Protein Structure Database](https://alphafold.ebi.ac.uk/). Chromosome entries link to their source in the [Nucleome Data Bank](https://ndb.rice.edu/) or [ENCODE](https://www.encodeproject.org/). Each chromosome ride uses one conformation. Source-specific notes and genomic annotations are shown with the model.

Built with Gemini 4 Carbon High and Codex Astra.
