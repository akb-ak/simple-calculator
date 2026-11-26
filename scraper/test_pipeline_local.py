#!/usr/bin/env python3
"""
Local end-to-end test of the extraction pipeline against real CCEA PDFs.
No Firebase needed — classification + extraction + snapshot rendering only.

Usage:
    python test_pipeline_local.py <series-folder> [--out snapshots]
e.g.
    python test_pipeline_local.py "C:/Users/akava/Downloads/ccea_papers/gcse/biology/past-papers/january-series-2019"
"""
import argparse
import io
import re
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).parent))
from ccea_scraper import extract_pages, parse_markscheme, parse_paper

# Page-0 classification — mirror of upload_local.py
def _read_page0(path):
    try:
        from pdfminer.high_level import extract_text_to_fp
        out = io.BytesIO()
        with open(path, 'rb') as fp:
            extract_text_to_fp(fp, out, page_numbers=[0], output_type='text', codec='utf-8')
        return out.getvalue().decode('utf-8', errors='replace')
    except Exception:
        return ''


def classify(text):
    t = text.lower()
    is_ms = bool(re.search(r'mark\s*scheme', t))
    m = re.search(r'\[([A-Z][A-Z0-9]{2,7})\]', text)
    unit_code = m.group(1) if m else ''
    return is_ms, unit_code


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('folder')
    ap.add_argument('--out', default='snapshots')
    ap.add_argument('--max-pairs', type=int, default=2)
    args = ap.parse_args()

    folder = Path(args.folder)
    out_dir = Path(args.out)
    out_dir.mkdir(exist_ok=True)

    qps, mss = {}, {}
    for pdf in sorted(folder.glob('*.pdf')):
        text = _read_page0(pdf)
        is_ms, code = classify(text)
        if not code:
            continue
        (mss if is_ms else qps)[code] = pdf
        print(f'{pdf.name[:60]:<62} {"MS" if is_ms else "QP"} [{code}]')

    pairs = [(c, qps[c], mss.get(c)) for c in qps]
    print(f'\n{len(pairs)} QP(s); testing first {args.max_pairs} with MS…\n')

    import pdfplumber
    tested = 0
    for code, qp, mspdf in pairs:
        if not mspdf or tested >= args.max_pairs:
            continue
        tested += 1
        print(f'═══ {code}: {qp.name} ═══')
        qp_pages = extract_pages(str(qp))
        ms_pages = extract_pages(str(mspdf))
        ms = parse_markscheme(ms_pages)
        questions = parse_paper(qp_pages, ms)

        ms_ns = sorted(ms.keys())
        got_ns = sorted(q['n'] for q in questions)
        print(f'  MS questions:    {ms_ns}')
        print(f'  extracted:       {got_ns}')
        missing = set(ms_ns) - set(got_ns)
        if missing:
            print(f'  *** MISSING: {sorted(missing)}')
        for q in questions:
            regions = q.get('regions', [])
            span = ', '.join(f"p{r['page']+1}:{r['y0']:.0f}-{r['y1']:.0f}" for r in regions)
            print(f"  Q{q['n']:>2} {q['type']:<12} {len(q['parts'])} parts / "
                  f"{q['marks']:>2} marks  [{span}]  {q['title'][:38]}")

        # Render snapshots
        from PIL import Image
        with pdfplumber.open(str(qp)) as pdf:
            for q in questions:
                crops = []
                for r in q.get('regions', []):
                    page = pdf.pages[r['page']]
                    y0, y1 = max(0, r['y0']), min(float(page.height), r['y1'])
                    if y1 - y0 < 8:
                        continue
                    x1 = max(100, float(page.width) - 30)
                    crops.append(page.crop((0, y0, x1, y1))
                                 .to_image(resolution=144).original.convert('RGB'))
                if not crops:
                    print(f"  Q{q['n']}: NO SNAPSHOT (no regions)")
                    continue
                if len(crops) == 1:
                    img = crops[0]
                else:
                    w = max(c.width for c in crops)
                    img = Image.new('RGB', (w, sum(c.height for c in crops)), 'white')
                    y = 0
                    for c in crops:
                        img.paste(c, (0, y))
                        y += c.height
                p = out_dir / f'{code}_q{q["n"]}.png'
                img.save(p)
        print(f'  snapshots → {out_dir}/\n')


if __name__ == '__main__':
    main()
