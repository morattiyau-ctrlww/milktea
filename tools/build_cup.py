"""
圓圓珍珠奶茶 — procedural asset build.

Run headless:
    Blender -b -P tools/build_cup.py -- --out scene.glb

Modelled after the real 700ml Lady BoBo cup: tall, tapered, thin-walled,
rounded foot. Five named parts so the web layer can take it apart:
Cup / Film / Straw / Tea / Pearl_##.

1 Blender unit == 1 Three.js unit. Cup is 1.9 tall, sits on y=0.
"""

import argparse
import json
import math
import os
import random
import sys

import bmesh
import bpy
from mathutils import Vector

# --------------------------------------------------------------------------- #
# scene bootstrap
# --------------------------------------------------------------------------- #

def wipe():
    bpy.ops.object.select_all(action="SELECT")
    bpy.ops.object.delete(use_global=False)
    for block in (bpy.data.meshes, bpy.data.materials, bpy.data.node_groups):
        for item in list(block):
            if item.users == 0:
                block.remove(item)


def link(ob):
    bpy.context.collection.objects.link(ob)
    return ob


def activate(ob):
    bpy.ops.object.select_all(action="DESELECT")
    ob.select_set(True)
    bpy.context.view_layer.objects.active = ob


# --------------------------------------------------------------------------- #
# geometry helpers
# --------------------------------------------------------------------------- #

def lathe(name, profile, segments=112, cap_start=True, cap_end=True, smooth=True, angle=38.0):
    """Revolve a (radius, z) profile around Z. Caps are fans to an axis vertex."""
    me = bpy.data.meshes.new(name)
    ob = bpy.data.objects.new(name, me)
    link(ob)

    bm = bmesh.new()
    rings = []
    for s in range(segments):
        a = 2.0 * math.pi * s / segments
        ca, sa = math.cos(a), math.sin(a)
        rings.append([bm.verts.new((r * ca, r * sa, z)) for (r, z) in profile])

    for s in range(segments):
        r0, r1 = rings[s], rings[(s + 1) % segments]
        for i in range(len(profile) - 1):
            try:
                bm.faces.new((r0[i], r0[i + 1], r1[i + 1], r1[i]))
            except ValueError:
                pass

    if cap_start:
        c = bm.verts.new((0.0, 0.0, profile[0][1]))
        for s in range(segments):
            a, b = rings[s][0], rings[(s + 1) % segments][0]
            try:
                bm.faces.new((c, b, a))
            except ValueError:
                pass
    if cap_end:
        c = bm.verts.new((0.0, 0.0, profile[-1][1]))
        for s in range(segments):
            a, b = rings[s][-1], rings[(s + 1) % segments][-1]
            try:
                bm.faces.new((c, a, b))
            except ValueError:
                pass

    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    bm.to_mesh(me)
    bm.free()
    me.update()

    if smooth:
        activate(ob)
        try:
            bpy.ops.object.shade_smooth_by_angle(angle=math.radians(angle))
        except Exception:
            try:
                bpy.ops.object.shade_smooth()
            except Exception:
                pass
    return ob


def sphere(name, radius, location, segments=22, rings=16):
    me = bpy.data.meshes.new(name)
    bm = bmesh.new()
    bmesh.ops.create_uvsphere(bm, u_segments=segments, v_segments=rings, radius=radius)
    bm.to_mesh(me)
    bm.free()
    ob = bpy.data.objects.new(name, me)
    link(ob)
    ob.location = location
    activate(ob)
    try:
        bpy.ops.object.shade_smooth()
    except Exception:
        pass
    return ob


# --------------------------------------------------------------------------- #
# materials
# --------------------------------------------------------------------------- #

def srgb(hexcode):
    h = hexcode.lstrip("#")
    out = []
    for i in (0, 2, 4):
        c = int(h[i:i + 2], 16) / 255.0
        out.append(c / 12.92 if c <= 0.04045 else ((c + 0.055) / 1.055) ** 2.4)
    return (out[0], out[1], out[2], 1.0)


def material(name, hexcolor, roughness=0.5, metallic=0.0, alpha=1.0, coat=0.0):
    mat = bpy.data.materials.new(name)
    mat.use_nodes = True
    bsdf = mat.node_tree.nodes.get("Principled BSDF")
    bsdf.inputs["Base Color"].default_value = srgb(hexcolor)
    bsdf.inputs["Roughness"].default_value = roughness
    bsdf.inputs["Metallic"].default_value = metallic
    bsdf.inputs["Alpha"].default_value = alpha
    if coat:
        bsdf.inputs["Coat Weight"].default_value = coat
        bsdf.inputs["Coat Roughness"].default_value = 0.1
    if alpha < 1.0:
        for attr, val in (("blend_method", "BLEND"), ("surface_render_method", "BLENDED")):
            try:
                setattr(mat, attr, val)
            except Exception:
                pass
    mat.diffuse_color = srgb(hexcolor)
    return mat


def assign(ob, mat):
    ob.data.materials.clear()
    ob.data.materials.append(mat)


# --------------------------------------------------------------------------- #
# the cup — tall, tapered, rounded foot, thin wall
# --------------------------------------------------------------------------- #

CUP_OUTER = [
    (0.086, 0.000),
    (0.128, 0.003),
    (0.196, 0.018),
    (0.256, 0.052),
    (0.292, 0.110),
    (0.316, 0.240),
    (0.352, 0.620),
    (0.396, 1.240),
    (0.418, 1.760),
    (0.424, 1.876),
    (0.426, 1.898),
]

CUP_INNER = [
    (0.414, 1.898),
    (0.412, 1.876),
    (0.406, 1.760),
    (0.384, 1.240),
    (0.340, 0.620),
    (0.304, 0.240),
    (0.280, 0.110),
    (0.244, 0.052),
    (0.184, 0.018),
    (0.072, 0.014),
]


def build_cup():
    profile = CUP_OUTER + CUP_INNER
    return lathe("Cup", profile, segments=128, cap_start=True, cap_end=True, angle=44.0)


def build_tea():
    """Milk tea column, 8 mm clear of the cup wall, surface just under the seal."""
    profile = [
        (0.150, 0.030),
        (0.230, 0.060),
        (0.272, 0.140),
        (0.300, 0.300),
        (0.334, 0.640),
        (0.376, 1.240),
        (0.398, 1.720),
        (0.400, 1.790),
        (0.392, 1.800),
    ]
    return lathe("Tea", profile, segments=112, cap_start=True, cap_end=True, angle=50.0)


def build_film():
    """Foil seal: crimped over the rim, with a visible overhang."""
    profile = [
        (0.452, 1.862),
        (0.456, 1.880),
        (0.452, 1.899),
        (0.446, 1.906),
        (0.430, 1.910),
    ]
    return lathe("Film", profile, segments=128, cap_start=True, cap_end=True, angle=30.0)


def build_straw():
    length = 2.06
    ob = lathe(
        "Straw",
        [(0.041, 0.0), (0.043, 0.010), (0.043, length - 0.010), (0.038, length)],
        segments=36,
        cap_start=True,
        cap_end=True,
        angle=40.0,
    )
    ob.rotation_euler = (math.radians(2.5), math.radians(-7.0), 0.0)
    bpy.context.view_layer.update()
    lowest = min((ob.matrix_world @ v.co).z for v in ob.data.vertices)
    ob.location.z += 0.14 - lowest
    return ob


def build_pearls():
    """Pack the bottom of the cup with translucent boba."""
    rnd = random.Random(2024)
    placed = []           # (x, y, z, r)
    attempts = 0
    radius_min, radius_max = 0.042, 0.060
    ceiling = 0.62

    while len(placed) < 46 and attempts < 9000:
        attempts += 1
        r = rnd.uniform(radius_min, radius_max)
        max_radial = 0.285 - r
        if max_radial <= 0:
            continue
        # bias towards the wall so the pile reads as packed
        rr = max_radial * math.sqrt(rnd.uniform(0.05, 1.0))
        a = rnd.uniform(0, 2 * math.pi)
        x, z = rr * math.cos(a), rr * math.sin(a)
        y = rnd.uniform(r + 0.012, ceiling - r)
        ok = True
        for (px, pz, py, pr) in placed:
            if (x - px) ** 2 + (z - pz) ** 2 + (y - py) ** 2 < (r + pr) ** 2 * 0.92:
                ok = False
                break
        if ok:
            placed.append((x, z, y, r))

    pearls = []
    for i, (x, z, y, r) in enumerate(placed):
        pearls.append(sphere(f"Pearl_{i + 1:02d}", r, (x, y, z)))
    return pearls


# --------------------------------------------------------------------------- #
# main
# --------------------------------------------------------------------------- #

def main():
    argv = sys.argv[sys.argv.index("--") + 1:] if "--" in sys.argv else []
    ap = argparse.ArgumentParser()
    ap.add_argument("--out", default="scene.glb")
    args = ap.parse_args(argv)

    wipe()

    m_cup = material("CupMat", "#fbfaf6", roughness=0.06, alpha=0.22)
    m_film = material("FilmMat", "#fbf7ee", roughness=0.38, metallic=0.05)
    m_tea = material("TeaMat", "#e0b483", roughness=0.24)
    m_pearl = material("PearlMat", "#c8863f", roughness=0.18, coat=0.5)
    m_straw = material("StrawMat", "#8e2f22", roughness=0.34)

    cup = build_cup(); assign(cup, m_cup)
    tea = build_tea(); assign(tea, m_tea)
    film = build_film(); assign(film, m_film)
    straw = build_straw(); assign(straw, m_straw)
    pearls = build_pearls(); [assign(p, m_pearl) for p in pearls]

    out = os.path.abspath(args.out)
    bpy.ops.export_scene.gltf(
        filepath=out,
        export_format="GLB",
        export_apply=True,
        export_yup=True,
        export_materials="EXPORT",
        export_cameras=False,
        export_lights=False,
        export_extras=False,
        use_visible=True,
        export_normals=True,
        export_texcoords=True,
    )

    tris = 0
    for ob in bpy.data.objects:
        if ob.type == "MESH":
            tris += sum(max(0, len(p.vertices) - 2) for p in ob.data.polygons)

    summary = {
        "glb": out,
        "bytes": os.path.getsize(out),
        "objects": len([o for o in bpy.data.objects if o.type == "MESH"]),
        "triangles": tris,
        "pearls": len(pearls),
        "materials": [m.name for m in bpy.data.materials],
    }
    print("@@DSH_BUILD@@" + json.dumps(summary))


if __name__ == "__main__":
    main()
