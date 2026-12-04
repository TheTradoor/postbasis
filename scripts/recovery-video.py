"""Render a 48-second evidence walkthrough. Requires Pillow and ffmpeg.

This is a motion graphic of the recorded run, not a screen recording or live feed.
"""
import json
import math
import subprocess
from functools import lru_cache
from pathlib import Path
from PIL import Image, ImageDraw, ImageFont

root = Path(__file__).resolve().parents[1]
run = json.loads((root / 'public/evidence/recovery-devnet.json').read_text())
assert run['status'] == 'passed' and run['transactionCount'] == 10
assert len(run['phases']) == 12 and all(p['status'] == 'passed' for p in run['phases'])
assert run['finalState']['spendableLamports'] == '0'
font_path = str(root / 'public/assets/manrope.ttf')
@lru_cache(maxsize=64)
def font(size):
    face = ImageFont.truetype(font_path, size)
    face.set_variation_by_axes([500])
    return face
colors = {'white': '#eeeeee', 'gray': '#a7a7a7', 'muted': '#818181', 'line': '#303030', 'accent': '#bed0c4'}
scenes = [
    ('Create & protect', 'A vault. A recoverable session.', '0.01', 'DEVNET SOL DEPOSITED',
     ['The session was encrypted before initialization.', 'A fresh process restored it, created the vault,', 'and deposited 0.01 devnet SOL.'],
     'Backup saved before the first transaction.', ['initialize']),
    ('Lose & restore', 'The process ended. Authority returned.', '0.001', 'SOL WITHDRAWN AFTER RESTORE',
     ['The previous process exited. A new process read', 'the encrypted file, verified the devnet account,', 'and signed a withdrawal with the recovered key.'],
     'Restoring the session sent zero transactions.', ['restore-withdraw']),
    ('Rotate & verify', 'An old backup shows its limits.', '2', 'RETIRED AUTHORITY CHECKS',
     ['Replacement keys were backed up before rotation.', 'Older files correctly reported unavailable operator', 'and recovery authority. Their signing attempts stopped locally.'],
     'Neither missing-key check submitted a transaction.', ['rotate', 'rotate-recovery']),
    ('Recover control', 'A pending replacement survived.', '100', 'SLOTS IN THE TEST POLICY',
     ['The recovery request nominated a backed-up key.', 'After another process exit, the session was restored.', 'Recovery completed, then the new operator signed a withdrawal.'],
     'The recorded replacement became the active operator.', ['request-recovery', 'complete-recovery']),
    ('Reconcile once', 'One original signature. No resend.', '0', 'RECONCILIATION RESUBMISSIONS',
     ['The runner deliberately hid a confirmed deposit response.', 'Its unresolved signature was backed up and restored.', 'Reconciliation found that same transaction without a new deposit.'],
     'Response loss was injected. The transaction and receipt are real.', ['lost-response']),
    ('Verify & finish', 'Keys stayed. Signing waited.', '0', 'SPENDABLE SOL REMAINING',
     ['An injected RPC failure kept signing locked.', 'The restored keys survived until a checked refresh.', 'The final withdrawal returned the remaining spendable test funds.'],
     'Rent remains reserved. The recorded devnet run is complete.', ['withdraw-rest']),
]
output = root / 'public/downloads/postbasis-v0.4.1-walkthrough.mp4'
output.parent.mkdir(parents=True, exist_ok=True)
w, h, fps, seconds = 1920, 1080, 24, 8
proc = subprocess.Popen(['ffmpeg', '-y', '-hide_banner', '-loglevel', 'error', '-f', 'rawvideo',
    '-pixel_format', 'rgb24', '-video_size', f'{w}x{h}', '-framerate', str(fps), '-i', '-',
    '-an', '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '20', '-pix_fmt', 'yuv420p',
    '-movflags', '+faststart', str(output)], stdin=subprocess.PIPE)
try:
    for index, (label, title, metric, unit, lines, check, phases) in enumerate(scenes):
        base = Image.new('RGB', (w, h), '#000000'); d = ImageDraw.Draw(base)
        d.text((72, 42), 'postbasis', font=font(38), fill=colors['white'])
        d.text((1140, 57), 'RECORDED DEVNET VALIDATION / V0.4.1', font=font(20), fill=colors['gray'])
        d.line((72, 116, 1848, 116), fill=colors['line'], width=1)
        d.text((72, 153), 'RECOVERY, DEMONSTRATED.', font=font(24), fill=colors['white'])
        for x, amount, text in [(910, '10', 'confirmed transactions'), (1240, '12', 'fresh process phases'), (1570, '49', 'local tests passed')]:
            d.text((x, 145), amount, font=font(42), fill=colors['white'])
            d.text((x, 200), text, font=font(18), fill=colors['muted'])
        for i, (name, *_rest) in enumerate(scenes):
            y = 295 + i * 86
            if i == index: d.rounded_rectangle((72, y - 12, 366, y + 57), radius=6, outline='#777777', width=1)
            d.text((92, y + 5), name, font=font(23), fill=colors['white'] if i == index else colors['muted'])
        d.text((424, 275), label.upper(), font=font(19), fill=colors['muted'])
        # Fit the heading to the available width without clipping.
        size = 52
        while d.textlength(title, font=font(size)) > 1390: size -= 1
        d.text((424, 325), title, font=font(size), fill=colors['white'])
        for i, line in enumerate(lines): d.text((424, 430 + i * 47), line, font=font(28), fill=colors['gray'])
        d.text((424, 598), metric, font=font(78), fill=colors['white'])
        x = 454 + d.textlength(metric, font=font(78))
        d.text((x, 634), unit, font=font(20), fill=colors['muted'])
        d.line((424, 714, 424, 747), fill=colors['accent'], width=3)
        d.text((445, 715), check, font=font(23), fill=colors['white'])
        txs = [t for t in run['transactions'] if t['phase'] in phases]
        for i, tx in enumerate(txs):
            y = 790 + i * 49
            signature = tx['signature']
            shortened = signature[:22] + '...' + signature[-22:]
            d.text((424, y), 'CONFIRMED', font=font(17), fill=colors['accent'])
            d.text((580, y - 1), shortened, font=font(19), fill=colors['gray'])
            d.text((1350, y - 1), 'Slot ' + str(tx['slot']), font=font(19), fill=colors['muted'])
        d.line((72, 974, 1848, 974), fill=colors['line'], width=1)
        d.text((72, 1006), 'Devnet research. Upgradeable. Not independently audited.', font=font(20), fill=colors['muted'])
        d.text((1140, 1006), 'Full evidence: postbasis.bollish-eth.chatgpt.site', font=font(19), fill=colors['gray'])
        for frame in range(fps * seconds):
            image = base.copy(); draw = ImageDraw.Draw(image)
            progress = (index + frame / (fps * seconds)) / len(scenes)
            draw.rectangle((72, 964, 72 + round(1776 * progress), 966), fill=colors['accent'])
            # Ambient particles visualize continuity; they do not represent live data.
            for particle in range(34):
                phase = frame / fps * 0.35 + particle * 0.31
                px = 110 + particle * 6.2
                py = 862 + math.sin(phase) * 22
                shade = 95 + round(45 * math.sin(phase + 1))
                draw.ellipse((px, py, px + 2, py + 2), fill=(shade, shade, shade))
            proc.stdin.write(image.tobytes())
        print(f'Rendered {label}', flush=True)
finally:
    proc.stdin.close()
if proc.wait() != 0: raise RuntimeError('Video encoding failed')
print(f'Created {output.name}: {output.stat().st_size} bytes')
