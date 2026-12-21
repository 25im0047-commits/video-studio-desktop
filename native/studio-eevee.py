"""Optional draw adapter for locally authored, packed Blender 5 EEVEE scenes on Mac.

Save a camera animation in shot.blend at the target fps. Pack all resources.
Use renderer "eevee" on just that shot in shots.json. Frame 0 maps to frame_start.
No downloaded .blend files, linked libraries, simulation caches or external media.
This runs in the request folder only. Never load a scene in the desktop host.
"""
import os
from pathlib import Path
import re
import struct
import sys
import tempfile


def launch():
    blender = "/Applications/Blender.app/Contents/MacOS/Blender"
    if not os.access(blender, os.X_OK):
        raise RuntimeError("Blender.app が見つかりません。別のGPU方式を試写してください")
    # Replace the process so cancellation also stops Blender. Its progress and
    # library messages must never touch the BGRA stream.
    pipe = os.dup(1)
    os.set_inheritable(pipe, True)
    os.dup2(2, 1)
    os.execv(blender, [blender, "-b", "--factory-startup", "--disable-autoexec",
                       "--offline-mode", "--gpu-backend", "metal", "--python-exit-code", "21",
                       "--python", str(Path(__file__).resolve()), "--", "studio-eevee",
                       str(pipe), *sys.argv[1:]])


def frame_bgra(file, width, height):
    data = file.read_bytes()
    w, h, bits, flags = struct.unpack_from("<HHBB", data, 12)
    if (w, h, bits) != (width, height, 32) or data[1:3] != b"\0\2" or flags & 0x10:
        raise RuntimeError("EEVEE の画像形式が不正です")
    offset = 18 + data[0]
    stride = width * 4
    pixels = memoryview(data)[offset:offset + stride * height]
    if len(pixels) != stride * height:
        raise RuntimeError("EEVEE の描画が途中で終了しました")
    if flags & 0x20:
        return pixels
    return b"".join(pixels[i:i + stride] for i in range((height - 1) * stride, -1, -stride))


def render(pipe, name, *args):
    import bpy

    start, count, width, height, fps = map(int, args)
    if (not re.fullmatch("[a-z][a-z0-9_]{0,39}", name) or start < 0 or count < 1
            or min(width, height) < 16 or max(width, height) > 4096 or not 1 <= fps <= 120):
        raise ValueError("カットの描画条件を確認してください")
    root = Path.cwd()
    source = root / (name + ".blend")
    if not source.is_file() or source.is_symlink() or source.stat().st_nlink != 1:
        raise ValueError(name + ".blend が必要です")
    bpy.ops.wm.open_mainfile(filepath=str(source), load_ui=False, use_scripts=False)
    scene = bpy.context.scene
    r = scene.render
    if r.engine != "BLENDER_EEVEE" or scene.camera is None:
        raise ValueError("カメラのある EEVEE シーンが必要です。CPU描画への切り替えは行いません")
    if bpy.data.libraries or bpy.utils.blend_paths(absolute=True, packed=False):
        raise ValueError("外部参照を解消し、全素材を .blend にパックしてください")
    if scene.frame_start + start + count - 1 > scene.frame_end or abs(r.fps / r.fps_base - fps) > .0001:
        raise ValueError("カットの長さとfpsをシーンに合わせてください")
    r.resolution_x, r.resolution_y, r.resolution_percentage = width, height, 100
    r.pixel_aspect_x = r.pixel_aspect_y = 1
    r.use_sequencer = r.use_compositing = r.use_border = r.use_multiview = False
    r.film_transparent = False
    r.image_settings.file_format = "TARGA_RAW"
    r.image_settings.color_mode = "RGBA"
    r.image_settings.color_depth = "8"
    r.use_file_extension = True
    # Keep only a single display-referred frame on disk, including the scene's
    # view transform. No Pillow, OpenEXR bindings or frame-sequence export.
    with os.fdopen(int(pipe), "wb") as out, tempfile.TemporaryDirectory(dir=root) as scratch:
        image = Path(scratch) / "frame.tga"
        r.filepath = str(image)
        for i in range(start, start + count):
            if (root / "studio-closed").exists():
                raise InterruptedError("制作を停止しました")
            scene.frame_set(scene.frame_start + i)
            if bpy.ops.render.render(write_still=True) != {"FINISHED"}:
                raise RuntimeError("EEVEE の描画を中止しました")
            out.write(frame_bgra(image, width, height))
            image.unlink()


if __name__ == "__main__":
    if "bpy" in sys.modules:
        extra = sys.argv[sys.argv.index("--") + 1:]
        if extra[0] != "studio-eevee":
            raise ValueError("scene-render.cjs から実行してください")
        render(*extra[1:])
    else:
        launch()
