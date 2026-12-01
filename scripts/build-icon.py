#!/usr/bin/env python3
# Draws Dailies' icon, the sun coming up behind a row of tiles (chosen 30 Nov 2026,
# the same drawing as teloone.au's assets/icons/dailies.svg), and writes every copy
# the app ships from the one set of shapes below:
#
#   scripts/icon.svg                                  the drawing, 1024 square
#   web/icons/icon-192.png, icon-512.png              the website's icons
#   web/icons/maskable-192.png, maskable-512.png      the same, the drawing a little smaller
#   web/icons/apple-touch-icon.png                    180 square, for Add to Home Screen
#   ios/App/Assets.xcassets/AppIcon.appiconset/icon.png   1024 square, no transparency
#   app/src/main/res/drawable/ic_launcher_foreground.xml  Android's icon, over @color/icon_bg
#   app/src/main/res/drawable/ic_launcher_mono.xml        the same in one colour, for themed icons
#   the <link rel="icon"> in web/index.html and each game's page
#   the mark beside the name on the home page, and the picture on About
#
#   python scripts/build-icon.py
#
# Needs Python 3 with Pillow. Every square is opaque and full bleed: the phone and
# the browser round the corners themselves.
import math
import os
import re

from PIL import Image, ImageChops, ImageDraw

ROOT = os.path.normpath(os.path.join(os.path.dirname(os.path.abspath(__file__)), '..'))

# The drawing, on a 1024 square.
GROUND = '#18296A'
SUN = (512, 556, 276)            # centre x, centre y, radius
SUN_COLOUR = '#FFD034'
SHADE = (652, 676, 300)          # the sun's darker side, inside the sun only
SHADE_COLOUR = '#F7C21C'
HORIZON = 478                    # the sun shows above this line: the tray of tiles hides the rest
TILE = 216                       # each tile a square, with its corners rounded
TILE_R = 40
TILES = [                        # left x, face colour, edge colour (the edge shows 22 below the face)
    (164, '#8FA8FA', '#6C86DE'),
    (404, '#ECECEE', '#B9B9BF'),
    (644, '#4A6DE8', '#2F4FC0'),
]
FACE_Y, EDGE_Y = 506, 528
# The maskable icons keep the drawing inside the safe circle (80 per cent across).
MASKABLE = 0.9
# On Android the visible square is 72 of the 108 the layer is drawn on.
ANDROID_SCALE = 72 / 1024
ANDROID_SHIFT = (108 - 72) / 2


def svg(rounded=0, head='xmlns="http://www.w3.org/2000/svg" width="1024" height="1024"', ids=''):
    """The drawing as SVG. rounded: the corner radius of the ground; head: the <svg>'s own
    attributes; ids: a prefix for the clip ids, so two drawings on a page don't share them."""
    cx, cy, r = SUN
    sx, sy, sr = SHADE
    tiles = ''.join(
        f'<rect x="{x}" y="{EDGE_Y}" width="{TILE}" height="{TILE}" rx="{TILE_R}" fill="{edge}"/>'
        f'<rect x="{x}" y="{FACE_Y}" width="{TILE}" height="{TILE}" rx="{TILE_R}" fill="{face}"/>'
        for x, face, edge in TILES)
    corner = f' rx="{rounded}"' if rounded else ''
    return (
        f'<svg {head} viewBox="0 0 1024 1024">'
        f'<defs><clipPath id="{ids}up"><rect width="1024" height="{HORIZON}"/></clipPath>'
        f'<clipPath id="{ids}sun"><circle cx="{cx}" cy="{cy}" r="{r}"/></clipPath></defs>'
        f'<rect width="1024" height="1024"{corner} fill="{GROUND}"/>'
        f'<g clip-path="url(#{ids}up)"><circle cx="{cx}" cy="{cy}" r="{r}" fill="{SUN_COLOUR}"/>'
        f'<g clip-path="url(#{ids}sun)"><circle cx="{sx}" cy="{sy}" r="{sr}" fill="{SHADE_COLOUR}"/></g></g>'
        f'{tiles}</svg>')


# The mark beside the name at the top of the home page: the icon, its corners rounded
# as About rounds its picture (19 on 84).
BRAND = svg(rounded=232, head='width="26" height="26" aria-hidden="true"', ids='brand-')
# About's picture, 84 across with the same corners; the name under it says what it is.
ABOUT = svg(rounded=232, head='width="84" height="84" aria-hidden="true"', ids='about-')


def png(size, mark=1.0):
    """The drawing as an opaque square, drawn four times larger and brought down."""
    k = 4
    big = size * k
    unit = big / 1024
    at = lambda v: ((v - 512) * mark + 512) * unit
    img = Image.new('RGB', (big, big), GROUND)
    draw = ImageDraw.Draw(img)

    def disc(c):
        x, y, r = c
        m = Image.new('L', (big, big), 0)
        ImageDraw.Draw(m).ellipse([at(x - r), at(y - r), at(x + r), at(y + r)], fill=255)
        return m
    up = Image.new('L', (big, big), 0)
    ImageDraw.Draw(up).rectangle([0, 0, big, at(HORIZON)], fill=255)
    sun = ImageChops.multiply(disc(SUN), up)
    img.paste(SUN_COLOUR, mask=sun)
    img.paste(SHADE_COLOUR, mask=ImageChops.multiply(disc(SHADE), sun))
    for x, face, edge in TILES:
        for y, colour in ((EDGE_Y, edge), (FACE_Y, face)):
            draw.rounded_rectangle([at(x), at(y), at(x + TILE), at(y + TILE)], radius=TILE_R * mark * unit, fill=colour)
    return img.resize((size, size), Image.LANCZOS)


def rounded_rect_path(x, y, w, h, r):
    return (f'M{x + r},{y}h{w - 2 * r}a{r},{r} 0 0 1 {r},{r}v{h - 2 * r}a{r},{r} 0 0 1 -{r},{r}'
            f'h-{w - 2 * r}a{r},{r} 0 0 1 -{r},-{r}v-{h - 2 * r}a{r},{r} 0 0 1 {r},-{r}z')


def circle_path(x, y, r):
    return f'M{x - r},{y}a{r},{r} 0 1 0 {2 * r},0a{r},{r} 0 1 0 -{2 * r},0z'


def vector(mono):
    """Android's layer: the drawing on the 1024 square, scaled into the middle 72 of 108."""
    def p(d, colour, alpha=None, depth=2):
        pad = '    ' * depth
        return (f'{pad}<path\n{pad}    android:pathData="{d}"\n{pad}    android:fillColor="{colour}"'
                + (f'\n{pad}    android:fillAlpha="{alpha}"' if alpha is not None else '') + ' />\n')
    sun = circle_path(*SUN)
    # The sun shows above the horizon only; its darker side, inside the sun only.
    body = ('        <group>\n'
            f'            <clip-path android:pathData="M0,0h1024v{HORIZON}h-1024z" />\n'
            + p(sun, '#FFFFFF' if mono else SUN_COLOUR, depth=3))
    if not mono:
        body += ('            <group>\n'
                 f'                <clip-path android:pathData="{sun}" />\n'
                 + p(circle_path(*SHADE), SHADE_COLOUR, depth=4)
                 + '            </group>\n')
    body += '        </group>\n'
    for x, face, edge in TILES:
        body += p(rounded_rect_path(x, EDGE_Y, TILE, TILE, TILE_R), '#FFFFFF' if mono else edge, 0.5 if mono else None)
        body += p(rounded_rect_path(x, FACE_Y, TILE, TILE, TILE_R), '#FFFFFF' if mono else face)
    what = ('The sun coming up behind a row of tiles: a new set every morning. In one colour, for themed icons.'
            if mono else 'The sun coming up behind a row of tiles: a new set every morning. Made by scripts/build-icon.py.')
    return (f'<!-- {what} -->\n'
            '<vector xmlns:android="http://schemas.android.com/apk/res/android"\n'
            '    android:width="108dp"\n    android:height="108dp"\n'
            '    android:viewportWidth="108"\n    android:viewportHeight="108">\n'
            f'    <group\n        android:scaleX="{ANDROID_SCALE}"\n        android:scaleY="{ANDROID_SCALE}"\n'
            f'        android:translateX="{ANDROID_SHIFT}"\n        android:translateY="{ANDROID_SHIFT}">\n'
            f'{body}    </group>\n</vector>\n')


def favicon():
    """The <link rel="icon"> line, as the pages write it: the drawing with rounded corners."""
    s = svg(rounded=224, head='xmlns="http://www.w3.org/2000/svg"')
    return '<link rel="icon" href="data:image/svg+xml,' + s.replace('"', '%22').replace('#', '%23') + '">'


def write(rel, data):
    path = os.path.join(ROOT, rel)
    if isinstance(data, Image.Image):
        data.save(path, optimize=True)
    else:
        with open(path, 'w', encoding='utf-8', newline='\n') as f:
            f.write(data)
    print(rel)


def main():
    write('scripts/icon.svg', svg() + '\n')
    for size in (192, 512):
        write(f'web/icons/icon-{size}.png', png(size))
        write(f'web/icons/maskable-{size}.png', png(size, MASKABLE))
    write('web/icons/apple-touch-icon.png', png(180))
    write('ios/App/Assets.xcassets/AppIcon.appiconset/icon.png', png(1024))
    write('app/src/main/res/drawable/ic_launcher_foreground.xml', vector(False))
    write('app/src/main/res/drawable/ic_launcher_mono.xml', vector(True))
    line = favicon()
    pages = ['web/index.html'] + sorted(f'web/{d}/index.html' for d in os.listdir(os.path.join(ROOT, 'web'))
                                        if os.path.isfile(os.path.join(ROOT, 'web', d, 'index.html')))
    for rel in pages:
        path = os.path.join(ROOT, rel)
        with open(path, encoding='utf-8', newline='') as f:
            html = f.read()
        new, n = re.subn(r'<link rel="icon" href="data:image/svg\+xml,[^"]*">', lambda m: line, html)
        if n != 1:
            raise SystemExit(f'{rel}: expected one <link rel="icon">, found {n}')
        if rel == 'web/index.html':
            new, n = re.subn(r'(<div class="brand">\s*)<svg [^>]*>.*?</svg>', lambda m: m.group(1) + BRAND, new, flags=re.S)
            if n != 1:
                raise SystemExit(f'{rel}: expected the mark beside the name, found {n}')
            new, n = re.subn(r'(<div class="about-id">\s*)(?:<img [^>]*>|<svg [^>]*>.*?</svg>)', lambda m: m.group(1) + ABOUT, new, flags=re.S)
            if n != 1:
                raise SystemExit(f'{rel}: expected the picture on About, found {n}')
        if new != html:
            with open(path, 'w', encoding='utf-8', newline='') as f:
                f.write(new)
            print(rel)


if __name__ == '__main__':
    main()
