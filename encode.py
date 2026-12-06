#!/usr/bin/env python3
"""spec(JSON) -> 위키 이미지 URL 용 src 인코딩 (raw deflate + base64url, 표준 라이브러리만).

사용:
  python3 encode.py spec.json                     # src 문자열만 출력
  python3 encode.py spec.json --kind flow --base http://127.0.0.1:18081 \\   # 내부 전용: kubectl port-forward 주소
                    [--fmt png] [--width 900] [--theme dark]   # 완성된 URL / 마크다운 출력
  cat spec.json | python3 encode.py - --kind kpis --base http://localhost:8080 --md
"""
import argparse, base64, json, sys, zlib


def encode(spec_text: str) -> str:
    obj = json.loads(spec_text)  # 검증 겸 공백 제거
    raw = json.dumps(obj, ensure_ascii=False, separators=(",", ":")).encode("utf-8")
    c = zlib.compressobj(9, zlib.DEFLATED, -15)  # raw deflate
    return base64.urlsafe_b64encode(c.compress(raw) + c.flush()).rstrip(b"=").decode("ascii")


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("file", help="spec JSON 파일, - 면 stdin")
    ap.add_argument("--kind", choices=["flow", "seq", "lane", "kpis", "badge", "bar",
                                       "bscore", "cfstl", "mnode", "rrev", "rstep"])
    ap.add_argument("--base", default="http://localhost:8080")
    ap.add_argument("--fmt", choices=["png", "svg"], default="png")
    ap.add_argument("--width", type=int)
    ap.add_argument("--theme", choices=["light", "dark"])
    ap.add_argument("--md", action="store_true", help="![](url) 로 출력")
    a = ap.parse_args()
    text = sys.stdin.read() if a.file == "-" else open(a.file, encoding="utf-8").read()
    src = encode(text)
    if not a.kind:
        print(src)
        return
    q = [f"src={src}"]
    if a.width: q.append(f"width={a.width}")
    if a.theme: q.append(f"theme={a.theme}")
    url = f"{a.base.rstrip('/')}/render/{a.kind}.{a.fmt}?{'&'.join(q)}"
    print(f"![{a.kind}]({url})" if a.md else url)
    if len(url) > 8000:
        print(f"경고: URL {len(url)}자 — 서버 상한(src 16KB)은 넘지 않지만 일부 프록시는 8KB 에서 자른다", file=sys.stderr)


if __name__ == "__main__":
    main()
