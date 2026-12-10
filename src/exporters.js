// Self-contained Exporters for ChimeraX (.py), VMD (.tcl), and PyMOL (.pml)
// Converts the active smoothed coaster spline & banking frames back into true PDB Ångström space
// so the dual steel rails, cross-ties, and 1st-person camera fly-through overlay directly onto the atomic structure!

import { WORLD_SCALE } from './coasterMath.js';

const SS_RGB = {
  HELIX: [1.00, 0.24, 0.55],
  SHEET: [1.00, 0.72, 0.01],
  LOOP:  [0.13, 0.83, 0.93],
  DNA:   [0.66, 0.33, 0.97],
  LIFT:  [0.45, 0.52, 0.62]
};

// Downsample track to ~220-320 clean segments in true PDB Ångström space for crisp, fast molecular scripts
function extractPDBSpaceCoaster(structure, track, targetSegments = 260) {
  const { M, points, tangents, normals, binormals, sampleMeta, yShift, closeLoop } = track;
  const step = Math.max(1, Math.floor(M / targetSegments));
  const halfGaugeAng = 0.52; // Ångström half-width between left & right rails (straddles ribbon nicely)
  const eyeHeightAng = 1.15; // Ångström rider eye offset above rails

  const indices = [];
  for (let i = 0; i < M; i += step) indices.push(i);
  if (!closeLoop && indices.at(-1) !== M - 1) indices.push(M - 1);
  const nodes = [];
  for (const i of indices) {
    const p = points[i];
    const ax = p.x / WORLD_SCALE + structure.center.x;
    const ay = (p.y - yShift) / WORLD_SCALE + structure.center.y;
    const az = p.z / WORLD_SCALE + structure.center.z;

    const b = binormals[i];
    const n = normals[i];
    const t = tangents[i];
    const ss = sampleMeta[i].ss || 'LOOP';
    const rgb = SS_RGB[ss] || SS_RGB.LOOP;

    nodes.push({
      center: [ax, ay, az],
      left:   [ax - b.x * halfGaugeAng, ay - b.y * halfGaugeAng, az - b.z * halfGaugeAng],
      right:  [ax + b.x * halfGaugeAng, ay + b.y * halfGaugeAng, az + b.z * halfGaugeAng],
      eye:    [ax + n.x * eyeHeightAng, ay + n.y * eyeHeightAng, az + n.z * eyeHeightAng],
      look:   [ax + n.x * (eyeHeightAng * 0.85) + t.x * 4.5, ay + n.y * (eyeHeightAng * 0.85) + t.y * 4.5, az + n.z * (eyeHeightAng * 0.85) + t.z * 4.5],
      up:     [n.x, n.y, n.z],
      forward:[t.x, t.y, t.z],
      rightV: [b.x, b.y, b.z],
      rgb,
      ss
    });
  }

  if (closeLoop && nodes.length > 2) {
    nodes.push(nodes[0]);
  }
  return nodes;
}

const f3 = (v) => v.map(x => x.toFixed(3)).join(' ');
const f3c = (v) => v.map(x => x.toFixed(3)).join(', ');

// Encode data as inert bytes for the native script languages, including local mmCIF files.
function encodedStructure(structure) {
  if (!structure.sourceText) throw new Error('Reload the structure before exporting it.');
  const bytes = new TextEncoder().encode(structure.sourceText);
  let binary = '';
  for (let offset = 0; offset < bytes.length; offset += 16384) {
    binary += String.fromCharCode(...bytes.subarray(offset, offset + 16384));
  }
  return btoa(binary);
}
const formatOf = structure => structure.sourceFormat === 'cif' ? 'cif' : 'pdb';
const safeLabel = value => String(value).replace(/[^A-Za-z0-9_.-]/g, '_').slice(0, 80) || 'structure';

/**
 * Generates a self-contained ChimeraX Python script (.py) that:
 * 1. Opens the PDB ID (or instructs opening local file if custom),
 * 2. Writes & loads a 3D BILD model of the dual-rail roller coaster + cross-ties in true PDB coordinates,
 * 3. Registers a `coaster_ride` function / command and runs a smooth fly-through!
 */
export function generateChimeraXScript(structure, track, speedMultiplier = 1.0) {
  const nodes = extractPDBSpaceCoaster(structure, track, 260);

  const bildLines = [
    '.comment Foldpark 3D BILD Track'
  ];

  for (let i = 0; i < nodes.length - 1; i++) {
    const a = nodes[i];
    const b = nodes[i + 1];
    bildLines.push(`.color ${f3(a.rgb)}`);
    bildLines.push(`.cylinder ${f3(a.left)} ${f3(b.left)} 0.11`);
    bildLines.push(`.cylinder ${f3(a.right)} ${f3(b.right)} 0.11`);
    if (i % 2 === 0) {
      bildLines.push(`.color 0.82 0.86 0.92`);
      bildLines.push(`.cylinder ${f3(a.left)} ${f3(a.right)} 0.065`);
    }
  }

  const cameraFramesJson = JSON.stringify(
    nodes.map(n => ({
      eye: n.eye.map(x => +x.toFixed(3)),
      forward: n.forward.map(x => +x.toFixed(4)),
      up: n.up.map(x => +x.toFixed(4)),
      right: n.rightV.map(x => +x.toFixed(4))
    }))
  );

  return `# ChimeraX Foldpark Script (${safeLabel(structure.pdbId)} - Chain ${safeLabel(track.chain.id)})
# How to use in ChimeraX:
#   File -> Open -> select this .py file
#   (or in the ChimeraX command line: open coaster_${safeLabel(structure.pdbId)}_${safeLabel(track.chain.id)}_chimerax.py)
# To launch a 1st-person ride along the track at any time, run in ChimeraX:
#   coaster_ride ${speedMultiplier.toFixed(2)}

import os
import tempfile
import numpy as np
from chimerax.core.commands import run, register, CmdDesc, FloatArg

BILD_DATA = """${bildLines.join('\n')}
"""

CAMERA_FRAMES = ${cameraFramesJson}

def setup_coaster(session):
    import base64
    from pathlib import Path
    with tempfile.TemporaryDirectory(prefix="foldpark_") as directory:
        source = Path(directory) / "${safeLabel(structure.pdbId)}.${formatOf(structure)}"
        source.write_bytes(base64.b64decode("${encodedStructure(structure)}"))
        models = run(session, f'open "{source}"')
        rail = Path(directory) / "Foldpark_track.bild"
        rail.write_text(BILD_DATA, encoding="utf-8")
        run(session, f'open "{rail}"')
    structure_id = models[0].atomspec
    run(session, f"cartoon {structure_id}")
    run(session, f"transparency {structure_id} 45 target c")
    run(session, "lighting soft; set bgColor #070b19; view")
    session._foldpark_overview = session.main_view.camera.position
    session._foldpark_handler = None

def coaster_overview_cmd(session):
    handler = getattr(session, "_foldpark_handler", None)
    if handler is not None:
        handler.remove()
        session._foldpark_handler = None
    session.main_view.camera.position = session._foldpark_overview

def coaster_ride_cmd(session, speed=${speedMultiplier.toFixed(2)}):
    """Fly in 1st-person along the Foldpark track in ChimeraX."""
    from chimerax.core.triggerset import DEREGISTER
    from chimerax.geometry import Place
    if getattr(session, "ui", None) is not None and session.ui.is_gui:
        run(session, "camera mono")
    coaster_overview_cmd(session)
    state = {"idx": 0.0}
    session._foldpark_frames_shown = 0
    step_per_frame = max(0.15, 0.85 * float(speed))

    def _on_frame(trigger_name, _data):
        i_float = state["idx"]
        if i_float > len(CAMERA_FRAMES) - 1:
            session._foldpark_handler = None
            session.main_view.camera.position = session._foldpark_overview
            return DEREGISTER
        i0 = int(i_float)
        i1 = min(len(CAMERA_FRAMES) - 1, i0 + 1)
        alpha = i_float - i0
        f0, f1 = CAMERA_FRAMES[i0], CAMERA_FRAMES[i1]

        eye = (1 - alpha) * np.array(f0["eye"]) + alpha * np.array(f1["eye"])
        fwd = (1 - alpha) * np.array(f0["forward"]) + alpha * np.array(f1["forward"])
        up  = (1 - alpha) * np.array(f0["up"]) + alpha * np.array(f1["up"])
        fwd /= np.linalg.norm(fwd) + 1e-9
        right = np.cross(fwd, up)
        right /= np.linalg.norm(right) + 1e-9
        up = np.cross(right, fwd)

        # ChimeraX Place takes [x_axis, y_axis, z_axis] as row vectors: [right, up, -fwd]
        session.main_view.camera.position = Place(axes=[right, up, -fwd], origin=eye)
        session._foldpark_frames_shown += 1
        state["idx"] += step_per_frame

    session._foldpark_handler = session.triggers.add_handler("new frame", _on_frame)

register("coaster_ride", CmdDesc(optional=[("speed", FloatArg)], synopsis="Ride the Foldpark track"), coaster_ride_cmd)
register("coaster_overview", CmdDesc(synopsis="Return to the Foldpark overview"), coaster_overview_cmd)
setup_coaster(session)
`;
}

/**
 * Generates a self-contained VMD Tcl script (.tcl) that loads the PDB,
 * draws the colored dual-rail 3D roller coaster, and defines `ride_coaster`.
 */
export function generateVMDScript(structure, track, speedMultiplier = 1.0) {
  const nodes = extractPDBSpaceCoaster(structure, track, 240);

  const drawCmds = [];
  const ssToVmdColor = { HELIX: 'magenta', SHEET: 'yellow', LOOP: 'cyan', DNA: 'purple', LIFT: 'silver' };

  let lastColor = '';
  for (let i = 0; i < nodes.length - 1; i++) {
    const a = nodes[i];
    const b = nodes[i + 1];
    const col = ssToVmdColor[a.ss] || 'cyan';
    if (col !== lastColor) {
      drawCmds.push(`graphics $coaster_mol color ${col}`);
      lastColor = col;
    }
    drawCmds.push(`graphics $coaster_mol cylinder {${f3(a.left)}} {${f3(b.left)}} radius 0.11 resolution 10`);
    drawCmds.push(`graphics $coaster_mol cylinder {${f3(a.right)}} {${f3(b.right)}} radius 0.11 resolution 10`);
    if (i % 2 === 0) {
      drawCmds.push(`graphics $coaster_mol color white`);
      drawCmds.push(`graphics $coaster_mol cylinder {${f3(a.left)}} {${f3(a.right)}} radius 0.06 resolution 8`);
      lastColor = 'white';
    }
  }

  const eyeList = nodes.map(n => `{${f3(n.eye)}}`).join(' ');
  const poseList = nodes.map(n => `{{${f3(n.rightV)}} {${f3(n.up)}} {${f3(n.forward.map(x => -x))}}}`).join(' ');

  return `# VMD Foldpark Script (${safeLabel(structure.pdbId)} - Chain ${safeLabel(track.chain.id)})
# How to use in VMD:
#   vmd -e coaster_${safeLabel(structure.pdbId)}_${safeLabel(track.chain.id)}_vmd.tcl
#   (or in VMD TkConsole: source coaster_${safeLabel(structure.pdbId)}_${safeLabel(track.chain.id)}_vmd.tcl)
# To ride the coaster in VMD, run in the console:
#   ride_coaster ${speedMultiplier.toFixed(2)}

display projection Perspective
color Display Background black
display depthcue off

set payload [binary decode base64 {${encodedStructure(structure)}}]
set fh [file tempfile temp_path]
fconfigure $fh -translation binary
puts -nonewline $fh $payload
close $fh
set coaster_protein [mol new $temp_path type ${formatOf(structure) === 'cif' ? 'pdbx' : 'pdb'} waitfor all]
file delete $temp_path
unset payload
mol rename $coaster_protein {${safeLabel(structure.pdbId)}}
mol modstyle 0 top NewCartoon 0.30 12.0 4.1 0
mol modcolor 0 top Structure
mol modmaterial 0 top Transparent

set coaster_mol [mol new]
mol rename $coaster_mol "Coaster_Track_${safeLabel(structure.pdbId)}"
graphics $coaster_mol material Glossy
${drawCmds.join('\n')}

display resetview

set ::coaster_eyes [list ${eyeList}]
set ::coaster_poses [list ${poseList}]
set ::coaster_models [list $coaster_protein $coaster_mol]
set ::coaster_fields {center_matrix rotate_matrix scale_matrix global_matrix}
foreach m $::coaster_models { set ::coaster_overview($m) [molinfo $m get $::coaster_fields] }
set ::coaster_clip [list [display get nearclip] [display get farclip]]
set ::coaster_after ""
set ::coaster_frame -1

proc coaster_overview {} {
    if {$::coaster_after ne ""} { after cancel $::coaster_after; set ::coaster_after "" }
    foreach m $::coaster_models {
        if {$m in [molinfo list]} { molinfo $m set $::coaster_fields $::coaster_overview($m) }
    }
    display nearclip set [lindex $::coaster_clip 0]
    display farclip set [lindex $::coaster_clip 1]
    display update
}

proc coaster_frame {i} {
    set eye [lindex $::coaster_eyes $i]
    lassign [lindex $::coaster_poses $i] right up back
    set rotate [list [concat $right 0] [concat $up 0] [concat $back 0] {0 0 0 1}]
    set center [transoffset [vecscale -1 $eye]]
    set size {{0.18 0 0 0} {0 0.18 0 0} {0 0 0.18 0} {0 0 0 1}}
    # VMD's OpenGL eye is at (0, 0, 2); align each model in the rider's frame.
    set offset [transoffset {0 0 2}]
    foreach m $::coaster_models { molinfo $m set $::coaster_fields [list $center $rotate $size $offset] }
    set ::coaster_frame $i
    display update
}

proc coaster_tick {i delay_ms} {
    if {$i >= [llength $::coaster_eyes]} { coaster_overview; return }
    coaster_frame $i
    set ::coaster_after [after $delay_ms [list coaster_tick [expr {$i+1}] $delay_ms]]
}

proc ride_coaster {{speed ${speedMultiplier.toFixed(2)}}} {
    coaster_overview
    display nearclip set 0.035
    display farclip set 60
    coaster_tick 0 [expr {int(max(8, 35.0 / max(0.05, $speed)))}]
}

puts "Coaster track loaded! Run 'ride_coaster ${speedMultiplier.toFixed(2)}' in the VMD console to ride."
`;
}

/**
 * Generates a self-contained PyMOL script (.pml) that fetches the PDB,
 * builds a Compiled Graphics Object (CGO) dual-rail coaster track,
 * and sets up a 1st-person camera fly-through movie!
 */
export function generatePyMOLScript(structure, track, speedMultiplier = 1.0) {
  const nodes = extractPDBSpaceCoaster(structure, track, 220);

  const cgoTuples = [];
  for (let i = 0; i < nodes.length - 1; i++) {
    const a = nodes[i];
    const b = nodes[i + 1];
    cgoTuples.push(`    9.0, ${f3c(a.left)}, ${f3c(b.left)}, 0.11, ${f3c(a.rgb)}, ${f3c(b.rgb)},`);
    cgoTuples.push(`    9.0, ${f3c(a.right)}, ${f3c(b.right)}, 0.11, ${f3c(a.rgb)}, ${f3c(b.rgb)},`);
    if (i % 2 === 0) {
      cgoTuples.push(`    9.0, ${f3c(a.left)}, ${f3c(a.right)}, 0.06, 0.85, 0.88, 0.94, 0.85, 0.88, 0.94,`);
    }
  }

  const pyFrames = JSON.stringify(
    nodes.map(n => ({
      eye: n.eye.map(x => +x.toFixed(3)),
      fwd: n.forward.map(x => +x.toFixed(4)),
      up: n.up.map(x => +x.toFixed(4)),
      right: n.rightV.map(x => +x.toFixed(4))
    }))
  );

  return `# PyMOL Foldpark Script (${safeLabel(structure.pdbId)} - Chain ${safeLabel(track.chain.id)})
# How to use in PyMOL:
#   pymol coaster_${safeLabel(structure.pdbId)}_${safeLabel(track.chain.id)}_pymol.pml
#   (or File -> Run Script... and press PLAY on the PyMOL movie controls!)

bg_color black
set orthoscopic, 0
set field_of_view, 72
python
from pymol import cmd
import base64
import tempfile
from pathlib import Path
with tempfile.TemporaryDirectory(prefix="foldpark_") as directory:
    source = Path(directory) / "coaster.${formatOf(structure)}"
    source.write_bytes(base64.b64decode("${encodedStructure(structure)}"))
    cmd.load(str(source), "foldpark_structure")
python end
hide everything, foldpark_structure
show cartoon, foldpark_structure and polymer
set cartoon_transparency, 0.45, foldpark_structure
show sticks, foldpark_structure and organic
show spheres, foldpark_structure and inorganic

python
from pymol import cmd, cgo
import json

cgo_track = [
${cgoTuples.join('\n')}
]
cmd.load_cgo(cgo_track, "protein_coaster_track")

frames = json.loads('${pyFrames}')
selected = frames
n_frames = len(selected) + 2
cmd.orient("foldpark_structure")
cmd.zoom("all", buffer=4)
overview = cmd.get_view()
cmd.mset(f"1 x{n_frames}")
cmd.set("movie_loop", 0)
cmd.set("movie_fps", max(1, 30 * ${speedMultiplier.toFixed(2)}))
cmd.frame(1)
cmd.set_view(overview)
cmd.mview("store", first=1)

for idx, fr in enumerate(selected, start=2):
    r = fr["right"]
    u = fr["up"]
    f = fr["fwd"]
    e = fr["eye"]
    # PyMOL 18-element view tuple:
    # [0..8] 3x3 rotation matrix (camera X=right, Y=up, Z=-forward),
    # [9..11] camera offset (0, 0, -0.1), [12..14] origin=eye, [15..17] slab/orthoscopic
    view = (
        r[0], u[0], -f[0],
        r[1], u[1], -f[1],
        r[2], u[2], -f[2],
        0.0,  0.0,  -0.1,
        e[0], e[1],  e[2],
        0.2,  250.0, 0.0
    )
    cmd.frame(idx)
    cmd.set_view(view)
    cmd.mview("store", first=idx)

cmd.frame(n_frames)
cmd.set_view(overview)
cmd.mview("store", first=n_frames)
cmd.frame(1)
print(f"Foldpark ready ({n_frames} frames)! Press PLAY in PyMOL to ride.")
python end
`;
}

export function triggerTextDownload(filename, content) {
  const blob = new Blob([content], { type: 'text/plain;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  setTimeout(() => URL.revokeObjectURL(url), 1500);
}
