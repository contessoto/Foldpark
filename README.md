# Foldpark

Foldpark turns a protein backbone or a 3D chromosome model into a roller coaster. Pick a residue or genomic interval on the 3D structure, then ride from that point in your browser or a compatible WebXR headset.

[Open Foldpark](https://contessotolab.org/foldpark/) · [Screenshot gallery](gallery/) · [Contessoto Lab](https://contessotolab.org/#software)

[![Rotating Foldpark tracks for myoglobin (PDB 1MBN) and chromosome 1 in A549 (NDB), with the Comet and Nova carts spinning above them](gallery/foldpark-rotation.gif)](https://contessotolab.org/foldpark/)

| Comet on myoglobin (1MBN) · Ultra on desktop, Auto on mobile | Orbit on chromosome 22 · A673 (ENCODE) |
| --- | --- |
| [![Two red Comet cars climbing helix A at valine 10 in myoglobin, with Ultra graphics](gallery/myoglobin-ultra.webp)](https://contessotolab.org/foldpark/?pdb=1MBN&theme=cellular&cart=comet&cam=chase&speed=0.65&quality=desktop-ultra) | [![Orbit following the purple B3 track on chromosome 22 in A673](gallery/encode-a673-chromosome-22.webp)](https://contessotolab.org/foldpark/?encode=ENCFF837YND&trajectory=replica1_chr22&cam=chase&closed=0&theme=aurora&smooth=90&color=ss&atoms=0&supports=0&speed=0.85&chains=0&cart=capsule) |

## Take a ride

1. Choose **Proteins** or **Chromosomes**, then **Circuits**. The track and cart rotate automatically. Drag to take control, scroll to zoom or select **Auto-rotate** to resume. Try the pink α-helices in [myoglobin](https://contessotolab.org/foldpark/) or follow the genomic intervals along [chromosome 22 in A673](https://contessotolab.org/foldpark/?encode=ENCFF837YND&trajectory=replica1_chr22&cam=chase&closed=0&theme=aurora&smooth=90&color=ss&atoms=0&supports=0&speed=0.85&chains=0&cart=capsule).
2. Open **Cart** to choose Comet, Pulse, Nova, the Skylark jet or the Orbit space capsule. Pick a background under **Scenery**. Foldpark starts with Comet in Cellular Drift at 0.65× unless a shared link specifies other settings.
3. Select **Board ride**. Tap the camera icon or press **C** to cycle through **First person** (**1**), **Third person** (**2**) and **Global view** (**3**).
4. Drag the orange **Speed** slider at the bottom to slow down or speed up during the ride. Press **Space** to pause or resume, **R** to restart and **Esc** to return to the current circuit’s overview. Select the **Foldpark** logo at the top left to start over with myoglobin and the default settings.
5. Choose **Share** to get a link and QR code with your ride settings. For a poster that opens the home screen, download the general Foldpark QR code as [PNG](https://contessotolab.org/software/foldpark-qr.png) or [SVG](https://contessotolab.org/software/foldpark-qr.svg).

## Compare and Challenge

How can two residues 121 steps apart sit just 5.2 Å from each other? Select **Compare** beside **Track** and **Structure** to measure distances in the original coordinates. Both activities are optional. You can still choose **Board ride** right away.

| Compare · Myoglobin | Challenge · Predict the closer residue |
| --- | --- |
| [![Valine 10 and methionine 131 in myoglobin, with the distance between their alpha carbons](gallery/compare-myoglobin.webp)](https://contessotolab.org/foldpark/?pdb=1MBN&compare=10-131) | [![A question about which valine lies closer to histidine 24 in 3D](gallery/challenge-myoglobin.webp)](https://contessotolab.org/foldpark/?pdb=1MBN&challenge=24-1-114) |

- **Compare** two positions by moving A or B on the sequence or tapping the model. Switch between **1D order** and **3D shape**, then start a ride at either point. Try [chromosome 1 in A549](https://contessotolab.org/foldpark/?chromosome=contessoto-a549-chr1&compare=12-4687) to compare genomic separation with distance in one 3D model.
- **Challenge** asks which point is closer to A in 3D. Pick B or C to reveal the fold and the distances. **Share** gives you a link and QR code for the unanswered question. **Save PNG** exports the question or the revealed answer as a slide.
- Select **← Back to Foldpark** at the top left (**← Foldpark** on small screens) or press **Esc** to return with the same structure loaded.

## On a phone

On narrow screens, tap the speed value at the bottom right, drag the slider, then tap the check mark to return to the timeline. Drag over the scene to look around. On supported phones, tap **Motion look** to steer the camera by turning the phone. You can still drag with motion enabled.

| Ubiquitin | Adjusting speed in myoglobin | Chromosome 1 in A549 |
| --- | --- | --- |
| [![Ubiquitin overview on a phone with Pulse selected](gallery/phone-protein.webp)](https://contessotolab.org/foldpark/?pdb=1UBQ&cart=pulse&theme=cellular&closed=0) | [![Cockpit view of myoglobin on a phone with the speed slider open at 0.80×](gallery/phone-speed.webp)](https://contessotolab.org/foldpark/?pdb=1MBN&theme=cellular&cart=jet&cam=cockpit&speed=0.80) | [![Chromosome 1 overview in portrait orientation with Nova selected](gallery/phone-chromosome.webp)](https://contessotolab.org/foldpark/?chromosome=contessoto-a549-chr1&cart=nova&theme=cellular) |

[See the landscape view, all five carts and more examples](gallery/)

## Choose a starting point

| Choose a starting point · Helix C | Highlight a compartment · A1 |
| --- | --- |
| [![Leucine 40 in helix C selected on the sequence and the 3D track, with Ride from here available](gallery/myoglobin-helix-c.webp)](https://contessotolab.org/foldpark/?pdb=1MBN&theme=cellular&cart=comet&cam=chase) | [![A1 highlighted in red along chromosome 1 in A549, with 1,355 of 4,980 beads selected](gallery/a549-compartment-a1.webp)](https://contessotolab.org/foldpark/?chromosome=contessoto-a549-chr1&cart=nova&theme=cellular) |

- Switch between **Structure** and **Track** to compare the source coordinates with the ride. Drag along **Sequence** or **Bead order** and select **Ride from here**. The bar follows the original chain and excludes the return track.
- Select a color in the legend to highlight a secondary structure or chromatin compartment and see its share of the chain. Select it again to restore the full view.
- Enter a PDB accession or open a local PDB or mmCIF file. Local files stay in the browser.
- For your own chromosome, choose **Chromosomes → Circuits → Open .ndb / .cndb**. Foldpark reads the first available conformation for each chromosome or copy. It recognizes both HDF5-based CNDB files (using Jim Robinson’s [hdf5-indexed-reader](https://github.com/jrobinso/hdf5-indexed-reader)) and [native CNDB 5.0 and 5.1](https://github.com/junioreif/OpenMiChroM/blob/main/docs/source/Reference/cndb_archive_layout.rst). No conversion or upload is needed.
- The [NDB chromosome library](https://contessotolab.org/foldpark/?chromosome) opens with chromosome 1 in A549 from Contessoto et al. (2020). Smoothing changes the track geometry. The source beads show the original positions.
- In **Ride settings → Basic**, enable **Contact map** to see which parts of the structure come close in 3D. The map is off by default. [Try it with ubiquitin](https://contessotolab.org/foldpark/?pdb=1UBQ&theme=black&cart=jet&cam=chase&speed=0.65&supports=0&contacts=1&closed=0).
- In **Camera & VR**, choose **Reset view** to face forward again. Open **Capture** for **Save PNG** or **Record Clip** (12 seconds, silent).
- Rides start with the track alone. In **Ride settings → Advanced → Visuals & export**, enable **Cα atoms** to see the backbone and cofactors, or **Other chains** to see neighboring chains. For chromosomes, use **Visuals → Source chromatin beads**.
- Graphics adapt to your device by default. To set the quality manually, open **Ride settings → Advanced → Visuals & export → Graphics**.

## Run locally

Use a current Node.js LTS version with npm. From the project directory, run the development server.

```sh
npm ci
npm run dev
```

Run the tests with `npm test`. For a static deployment, run `npm run build` and serve the resulting `dist/` directory. ENCODE rides stream the selected conformation from the public source on demand.

## Molecular viewers

Under **Advanced → Visuals & export**, download the protein and its track as a script for ChimeraX, VMD or PyMOL. The [myoglobin examples](examples/1MBN) include the coordinates and can run offline.

| Viewer | Load the exported file | Start the ride |
| --- | --- | --- |
| ChimeraX | Open the `.py` file in ChimeraX | `coaster_ride 1` |
| VMD | In the Tcl console, enter `source {path/to/script.tcl}` | `ride_coaster 1` |
| PyMOL | Use **File → Run Script** to open the `.pml` | Press **Play** |

## Data and development credits

Protein entries come from the [Protein Data Bank](https://www.rcsb.org/). UniProt accessions can be used to retrieve a predicted structure from the [AlphaFold Protein Structure Database](https://alphafold.ebi.ac.uk/). Chromosome entries link to their source in the [Nucleome Data Bank](https://ndb.rice.edu/) or [ENCODE](https://www.encodeproject.org/). Each chromosome ride uses one conformation. Source-specific notes and genomic annotations are shown with the model.

Built with Gemini 4 Carbon High and Codex Astra.

## License

Foldpark’s original source code is available under the [MIT License](LICENSE). Include the copyright and permission notices when distributing copies or substantial portions of the software.

Third-party libraries and fonts keep their own licenses. See the notices for [Three.js](public/three-license.txt), [hdf5-indexed-reader](public/hdf5-reader-license.txt), [Lucide and Feather](public/lucide-license.txt), [QR Code Generator](public/qrcode-generator-license.txt), [Barlow](public/fonts/barlow-LICENSE.txt) and [Space Grotesk](public/fonts/space-grotesk-LICENSE.txt).

Protein and chromosome data remain subject to the terms of their [original sources](#data-and-development-credits).
