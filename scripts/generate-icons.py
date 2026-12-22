"""Generate crisp macOS app icon (assets/icon.png, 1024x1024) and menu bar template icon (assets/trayTemplate.png, 32x32).
Zero third-party dependencies — pure Python stdlib PNG encoder.
Draws the MIT-licensed original Aperture (nine curved leaves around a glowing light).
"""
import math
import os
import struct
import zlib

ASSETS = os.path.join(os.path.dirname(os.path.abspath(__file__)), '..', 'assets')


def write_png(path, width, height, rgba_bytes):
    def chunk(tag, data):
        crc = zlib.crc32(tag + data) & 0xFFFFFFFF
        return struct.pack('>I', len(data)) + tag + data + struct.pack('>I', crc)

    raw = bytearray()
    stride = width * 4
    for y in range(height):
        raw.append(0)
        raw.extend(rgba_bytes[y * stride:(y + 1) * stride])

    ihdr = struct.pack('>IIBBBBB', width, height, 8, 6, 0, 0, 0)
    data = b'\x89PNG\r\n\x1a\n' + chunk(b'IHDR', ihdr) + chunk(b'IDAT', zlib.compress(bytes(raw), 6)) + chunk(b'IEND', b'')
    with open(path, 'wb') as f:
        f.write(data)
    print(f'wrote {os.path.abspath(path)} ({width}x{height}, {len(data)} bytes)')


def clamp01(v):
    return 0.0 if v < 0.0 else (1.0 if v > 1.0 else v)


def smoothstep(edge0, edge1, x):
    t = clamp01((x - edge0) / (edge1 - edge0))
    return t * t * (3.0 - 2.0 * t)


def render_aperture(size, template=False):
    buf = bytearray(size * size * 4)
    half = (size - 1) * 0.5
    inv = 2.0 / size
    tau = 2.0 * math.pi
    blades = 9
    sector = tau / blades

    # Slight macOS rounded-squircle safe padding
    for y in range(size):
        ny = (y - half) * inv
        for x in range(size):
            nx = (x - half) * inv
            r = math.hypot(nx, ny)
            ang = math.atan2(ny, nx)
            if ang < 0:
                ang += tau

            if template:
                # Monochrome black template icon for macOS Menu Bar
                outer = 1.0 - smoothstep(0.86, 0.94, r)
                inner_cut = smoothstep(0.24, 0.30, r)
                ring = outer * inner_cut
                # Carve 9 curved leaf slits
                twist = ang - (r - 0.25) * 1.45
                phase = (twist % sector) / sector
                slit = smoothstep(0.08, 0.16, phase) * (1.0 - smoothstep(0.82, 0.90, phase))
                ring_edge = smoothstep(0.72, 0.76, r)
                alpha = clamp01(ring * max(slit, ring_edge))
                idx = (y * size + x) * 4
                buf[idx] = 0
                buf[idx + 1] = 0
                buf[idx + 2] = 0
                buf[idx + 3] = int(alpha * 255)
                continue

            # Full-color macOS squircle background + Aperture
            # Rounded square mask (macOS Big Sur+ icon silhouette)
            ax = abs(nx)
            ay = abs(ny)
            corner_r = 0.28
            box_half = 0.86 - corner_r
            qx = max(ax - box_half, 0.0)
            qy = max(ay - box_half, 0.0)
            sdf_box = math.hypot(qx, qy) - corner_r
            bg_alpha = 1.0 - smoothstep(-0.008, 0.008, sdf_box)
            if bg_alpha <= 0.001:
                continue

            # Deep obsidian gradient (#0D0F11 -> #080B0F)
            g = clamp01(0.5 - ny * 0.5)
            cr = 8.0 + 9.0 * g
            cg = 10.0 + 11.0 * g
            cb = 13.0 + 15.0 * g

            # Subtle outer rim light
            rim = smoothstep(-0.022, -0.004, sdf_box) * (1.0 - smoothstep(-0.004, 0.006, sdf_box))
            cr += rim * 36.0
            cg += rim * 54.0
            cb += rim * 68.0

            # Outer mount ring
            ring_outer = 1.0 - smoothstep(0.67, 0.69, r)
            ring_inner = smoothstep(0.60, 0.62, r)
            mount = ring_outer * ring_inner
            cr = cr * (1.0 - mount) + 32.0 * mount
            cg = cg * (1.0 - mount) + 46.0 * mount
            cb = cb * (1.0 - mount) + 58.0 * mount

            # Signal cyan hairline ring
            hair = (1.0 - smoothstep(0.662, 0.674, r)) * smoothstep(0.646, 0.658, r)
            cr = cr * (1.0 - hair * 0.85) + 128.0 * hair * 0.85
            cg = cg * (1.0 - hair * 0.85) + 219.0 * hair * 0.85
            cb = cb * (1.0 - hair * 0.85) + 237.0 * hair * 0.85

            # 9 curved graphite/ice-blue Aperture leaves
            in_leaves = (1.0 - smoothstep(0.59, 0.61, r)) * smoothstep(0.18, 0.22, r)
            if in_leaves > 0.001:
                twist = ang - (r - 0.20) * 1.65
                sec_idx = int((twist % tau) / sector)
                phase = (twist % sector) / sector
                shade = sec_idx / float(blades)
                gap = smoothstep(0.035, 0.065, phase) * (1.0 - smoothstep(0.92, 0.96, phase))
                edge_hl = (1.0 - smoothstep(0.05, 0.10, phase)) * smoothstep(0.03, 0.055, phase)
                lm = in_leaves * gap
                lr = 24.0 + 18.0 * shade + edge_hl * 110.0
                lg = 46.0 + 36.0 * shade + edge_hl * 155.0
                lb = 66.0 + 48.0 * shade + edge_hl * 165.0
                cr = cr * (1.0 - lm) + lr * lm
                cg = cg * (1.0 - lm) + lg * lm
                cb = cb * (1.0 - lm) + lb * lm

            # Center luminous core
            glow = math.exp(-(r * r) / (2.0 * 0.13 * 0.13))
            cr += glow * 95.0
            cg += glow * 195.0
            cb += glow * 222.0

            core = 1.0 - smoothstep(0.105, 0.135, r)
            cr = cr * (1.0 - core) + 241.0 * core
            cg = cg * (1.0 - core) + 246.0 * core
            cb = cb * (1.0 - core) + 249.0 * core

            idx = (y * size + x) * 4
            buf[idx] = int(min(255, max(0, cr)))
            buf[idx + 1] = int(min(255, max(0, cg)))
            buf[idx + 2] = int(min(255, max(0, cb)))
            buf[idx + 3] = int(bg_alpha * 255)

    return buf


if __name__ == '__main__':
    os.makedirs(ASSETS, exist_ok=True)
    # 512x512 renders quickly and crisp; upscale? Let's render 1024x1024 directly for crisp macOS icns!
    write_png(os.path.join(ASSETS, 'icon.png'), 1024, 1024, render_aperture(1024, template=False))
    write_png(os.path.join(ASSETS, 'trayTemplate.png'), 32, 32, render_aperture(32, template=True))
    write_png(os.path.join(ASSETS, 'trayTemplate@2x.png'), 64, 64, render_aperture(64, template=True))
