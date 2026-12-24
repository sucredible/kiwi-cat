"""고양이 모델 + 화면 코드 + three.js를 index.html 파일 하나로 묶는다.

실행:  python3 build_page.py
three.js를 새 버전으로 바꿀 때만:  python3 build_page.py --three <three 패키지 폴더>
"""
import base64
import json
import re
import struct
import sys
from pathlib import Path

HERE = Path(__file__).resolve().parent
SRC = HERE / "src"
LIB = SRC / "three.bundle.js"


def names(block):
    """'A, B as C' 목록을 (원래 이름, 새 이름) 쌍으로."""
    out = []
    for item in filter(None, (s.strip() for s in block.split(","))):
        a, _, b = item.partition(" as ")
        out.append((a.strip(), (b or a).strip()))
    return out


def wrap(code, var, sources):
    """import/export로 된 모듈을 일반 스크립트에서 쓸 수 있는 함수로 감싼다."""
    exports, heads = [], []

    def on_import(m):
        pairs = ", ".join(a if a == b else f"{a}: {b}" for a, b in names(m[1]))
        heads.append(f"const {{ {pairs} }} = {sources[m[2]]};")
        return ""

    code = re.sub(r"^export\s*\{[^}]*\}\s*from\s*'[^']+';?", "", code, flags=re.M)
    code = re.sub(r"^import\s*\{([^}]*)\}\s*from\s*'([^']+)';?", on_import, code, flags=re.M)
    code = re.sub(r"^export\s*\{([^}]*)\};?", lambda m: exports.extend(names(m[1])) or "", code, flags=re.M)
    if re.search(r"^(import|export)\b", code, flags=re.M):
        raise SystemExit(f"{var}: 처리하지 못한 import/export가 남아 있습니다")
    ret = ", ".join(a if a == b else f"{b}: {a}" for a, b in exports)
    return f"const {var} = (() => {{\n" + "\n".join(heads) + "\n" + code + f"\nreturn {{ {ret} }};\n}})();\n"


def bundle_three(pkg):
    pkg = Path(pkg)
    rd = lambda p: (pkg / p).read_text(encoding="utf-8")
    S = {"./three.core.js": "_core", "three": "_three", "../utils/BufferGeometryUtils.js": "_bgu", "../utils/SkeletonUtils.js": "_sku"}
    js = wrap(rd("build/three.core.js"), "_core", S)
    js += wrap(rd("build/three.module.js"), "_mod", S) + "const _three = Object.assign({}, _core, _mod);\n"
    js += wrap(rd("examples/jsm/utils/BufferGeometryUtils.js"), "_bgu", S)
    js += wrap(rd("examples/jsm/utils/SkeletonUtils.js"), "_sku", S)
    js += wrap(rd("examples/jsm/loaders/GLTFLoader.js"), "_gltf", S)
    ver = json.loads(rd("package.json"))["version"]
    LIB.write_text(f"/* three.js {ver} (MIT License, https://threejs.org) - build_page.py가 묶은 파일 */\n"
                   f"window.THREE = (() => {{\n{js}return Object.assign({{}}, _three, _gltf);\n}})();\n", encoding="utf-8")


def split_glb(path):
    """glb에서 그림을 떼어 낸다. 그림은 따로 싣는 편이 어디서나 잘 열린다."""
    d = path.read_bytes()
    n = struct.unpack("<I", d[12:16])[0]
    j = json.loads(d[20:20 + n])
    b = d[20 + n + 8:]
    images = {}
    for im in j.pop("images", []):
        v = j["bufferViews"][im["bufferView"]]
        o = v.get("byteOffset", 0)
        images[im["name"]] = f"data:{im['mimeType']};base64," + base64.b64encode(b[o:o + v["byteLength"]]).decode()
    skip = set()
    used = {a["bufferView"] for a in j["accessors"]}
    out, views, remap = bytearray(), [], {}
    for i, v in enumerate(j["bufferViews"]):
        if i not in used:
            skip.add(i)
            continue
        out += b"\0" * (-len(out) % 4)
        o = v.get("byteOffset", 0)
        remap[i] = len(views)
        views.append({**v, "byteOffset": len(out)})
        out += b[o:o + v["byteLength"]]
    out += b"\0" * (-len(out) % 4)
    for a in j["accessors"]:
        a["bufferView"] = remap[a["bufferView"]]
    j["bufferViews"], j["buffers"] = views, [{"byteLength": len(out)}]
    j["materials"] = [{"name": m["name"], "pbrMetallicRoughness": {}} for m in j["materials"]]
    for k in ("textures", "samplers", "extensionsUsed", "extensionsRequired"):
        j.pop(k, None)
    js = json.dumps(j, separators=(",", ":")).encode()
    js += b" " * (-len(js) % 4)
    glb = struct.pack("<4sII", b"glTF", 2, 28 + len(js) + len(out)) + struct.pack("<I4s", len(js), b"JSON") + js
    glb += struct.pack("<I4s", len(out), b"BIN\0") + bytes(out)
    return base64.b64encode(glb).decode(), images


def main():
    if "--three" in sys.argv:
        bundle_three(sys.argv[sys.argv.index("--three") + 1])
    glb, images = split_glb(HERE / "cat.glb")
    pics = {"color": "fur_color", "mask": "fur_mask", "walk": "walk_color", "walkMask": "walk_mask", "tag": "tag_color"}
    model = json.dumps({"glb": glb, **{k: images[v] for k, v in pics.items()}})
    html = (SRC / "page.html").read_text(encoding="utf-8")
    safe = lambda s: s.replace("</script", "<\\/script")
    for tag, text in (("/*THREE*/", safe(LIB.read_text(encoding="utf-8"))), ("/*MODEL*/", f"window.CAT_MODEL = {model};"),
                      ("/*CAT*/", safe((SRC / "cat.js").read_text(encoding="utf-8")))):
        assert html.count(tag) == 1, tag
        html = html.replace(tag, text)
    out = HERE / "index.html"
    out.write_text(html, encoding="utf-8")
    print(f"index.html {out.stat().st_size / 1e6:.1f}MB")


if __name__ == "__main__":
    main()
