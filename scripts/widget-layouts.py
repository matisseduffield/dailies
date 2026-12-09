#!/usr/bin/env python3
# Writes the Android widgets' layouts (app/src/main/res/layout/widget_small.xml and
# widget_wide.xml): the games in a grid of cells, then the count and the streak along
# the bottom. Widgets.kt fills the cells. Run after changing this: python3 scripts/widget-layouts.py
import os
ROOT = os.path.join(os.path.dirname(os.path.abspath(__file__)), '..', 'app', 'src', 'main', 'res', 'layout')
GAMES = ['slugle', 'hunch', 'sorted', 'reach', 'cluey', 'mend', 'dated', 'overland', 'splice', 'shunt']

def cell(i, game, size, pad, badge):
    width = f'{size + 2 * pad}dp' if size else '0dp'
    weight = '' if size else '\n        android:layout_weight="1"'
    icon_w = f'{size}dp' if size else 'match_parent'
    # A weighted cell past the games keeps its place, so the icons stay in columns.
    vis = '' if game else f'\n        android:visibility="{'gone' if size else 'invisible'}"'
    off = max(2, pad - 1)
    return f'''    <FrameLayout
        android:id="@+id/cell{i}"
        android:clipToPadding="false"
        android:layout_width="{width}"
        android:layout_height="wrap_content"{weight}
        android:padding="{pad}dp"{vis}>
        <ImageView
            android:id="@+id/icon{i}"
            android:layout_width="{icon_w}"
            android:layout_height="wrap_content"
            android:adjustViewBounds="true"
            android:scaleType="fitCenter"
            android:importantForAccessibility="no"
            android:src="@drawable/widget_{game or 'slugle'}" />
        <ImageView
            android:id="@+id/badge{i}"
            android:layout_width="{badge}dp"
            android:layout_height="{badge}dp"
            android:layout_gravity="bottom|end"
            android:layout_marginEnd="-{off}dp"
            android:layout_marginBottom="-{off}dp"
            android:importantForAccessibility="no"
            android:src="@drawable/widget_done"
            android:visibility="gone" />
    </FrameLayout>'''

def grid(rows, per, shown, size, pad, badge):
    out = []
    n = 0
    for r in range(rows):
        cells = []
        for c in range(per):
            i = r * per + c
            game = GAMES[n] if c < shown and n < len(GAMES) else None
            if game: n += 1
            cells.append(cell(i, game, size, pad, badge))
        width = 'wrap_content' if size else 'match_parent'
        body = '\n'.join(cells).replace('\n', '\n        ')
        out.append(f'''        <LinearLayout
            android:id="@+id/row{r}"
            android:layout_width="{width}"
            android:layout_height="wrap_content"
            android:orientation="horizontal">
        {body}
        </LinearLayout>''')
    return '\n'.join(out)

def page(note, rows, per, shown, size, pad, badge, count_sp, label, streak_label, flame):
    return f'''<?xml version="1.0" encoding="utf-8"?>
<!-- {note} Made by scripts/widget-layouts.py. -->
<LinearLayout xmlns:android="http://schemas.android.com/apk/res/android"
    android:id="@android:id/background"
    android:layout_width="match_parent"
    android:layout_height="match_parent"
    android:background="@drawable/widget_bg"
    android:orientation="vertical"
    android:padding="14dp">
    <LinearLayout
        android:layout_width="match_parent"
        android:layout_height="wrap_content"
        android:layout_marginStart="-{pad}dp"
        android:layout_marginEnd="-{pad}dp"
        android:gravity="center_horizontal"
        android:orientation="vertical">
{grid(rows, per, shown, size, pad, badge)}
    </LinearLayout>
    <FrameLayout
        android:layout_width="match_parent"
        android:layout_height="0dp"
        android:layout_weight="1" />
    <LinearLayout
        android:layout_width="match_parent"
        android:layout_height="wrap_content"
        android:gravity="center_vertical"
        android:orientation="horizontal">
        <TextView
            android:id="@+id/countDone"
            android:layout_width="wrap_content"
            android:layout_height="wrap_content"
            android:includeFontPadding="false"
            android:maxLines="1"
            android:text="4"
            android:textColor="@color/widget_accent"
            android:textSize="{count_sp}sp" />
        <TextView
            android:id="@+id/countOf"
            android:layout_width="wrap_content"
            android:layout_height="wrap_content"
            android:includeFontPadding="false"
            android:maxLines="1"
            android:text=" of 10"
            android:textColor="@color/widget_muted"
            android:textSize="{count_sp}sp" />{label}
        <FrameLayout
            android:layout_width="0dp"
            android:layout_height="1dp"
            android:layout_weight="1" />
        <ImageView
            android:id="@+id/flame"
            android:layout_width="{flame}dp"
            android:layout_height="{flame}dp"
            android:importantForAccessibility="no"
            android:src="@drawable/widget_flame" />
        <TextView
            android:id="@+id/streak"
            android:layout_width="wrap_content"
            android:layout_height="wrap_content"
            android:layout_marginStart="2dp"
            android:fontFamily="sans-serif-medium"
            android:includeFontPadding="false"
            android:maxLines="1"
            android:text="{streak_label}"
            android:textColor="@color/widget_fire"
            android:textSize="{count_sp if not label else 15}sp" />
    </LinearLayout>
</LinearLayout>
'''

PLAYED = '''
        <TextView
            android:id="@+id/played"
            android:layout_width="wrap_content"
            android:layout_height="wrap_content"
            android:includeFontPadding="false"
            android:maxLines="1"
            android:text=" played"
            android:textColor="@color/widget_muted"
            android:textSize="14sp" />'''

open(os.path.join(ROOT, 'widget_small.xml'), 'w').write(page(
    "The small home screen widget: the games four to a row, today's count and the streak.",
    rows=3, per=4, shown=4, size=0, pad=3, badge=13, count_sp=21, label='', streak_label='5', flame=20))
open(os.path.join(ROOT, 'widget_wide.xml'), 'w').write(page(
    "The wide home screen widget: the games in two rows, each opening itself, then today's count and the streak.",
    rows=2, per=6, shown=5, size=40, pad=5, badge=17, count_sp=17, label=PLAYED, streak_label='5 day streak', flame=17))
