"""Tick shipped tools in BACKLOG and add changelog lines under today's heading. Usage: python3 scripts/tick.py DATE 'slug::line' ..."""
import subprocess, sys
date, items = sys.argv[1], sys.argv[2:]
# Definition of Done: never tick a tool whose verifier isn't green.
for it in items:
    slug = it.split("::", 1)[0]
    r = subprocess.run(["pnpm", "-s", "verify:tool", slug], capture_output=True, text=True)
    if r.returncode != 0:
        keys = ("✗", "✘", "Error", "Expected", "Received", "FAIL", "×")
        print("\n".join([l for l in (r.stdout + r.stderr).splitlines() if any(k in l for k in keys)][:20]))
        sys.exit(f"verify:tool {slug} failed; nothing ticked")
b = open("docs/BACKLOG.md").read()
c = open("apps/web/src/content/changelog.md").read()
head = f"## {date}\n\n"
if not c.startswith(head):
    c = head + "\n" + c
lines = ""
for it in items:
    slug, line = it.split("::", 1)
    key = f"- [ ] `{slug}`"
    assert key in b, slug
    b = b.replace(key, f"- [x] `{slug}`", 1)
    lines += f"- **New:** {line}\n"
c = head + lines + c[len(head):]
open("docs/BACKLOG.md", "w").write(b)
open("apps/web/src/content/changelog.md", "w").write(c)
