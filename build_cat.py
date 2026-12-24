"""턱시도 고양이를 코드로 빚는 블렌더 스크립트.

실행:  /Applications/Blender.app/Contents/MacOS/Blender --background --factory-startup --python-exit-code 1 --python build_cat.py
결과:  cat.blend (블렌더 원본), cat.glb (웹에서 쓰는 모델)

좌표: 1 = 약 10cm, 고양이는 -Y 쪽을 보고 앉아 있고 Z가 위쪽이다. +X가 고양이의 왼쪽.
"""
import math
import os

import bpy
import numpy as np
from mathutils import Matrix, Quaternion, Vector

HERE = os.path.dirname(os.path.abspath(__file__))
F = np.float32
TEX = 2048

HEAD = np.array([0.0, -0.32, 2.27], F)      # 머리 중심
EYE_R = 0.250
EYE = np.array([0.315, -0.455, 0.000], F) + HEAD
EYE_YAW, EYE_ROLL = math.radians(13), math.radians(4)   # 눈꼬리가 살짝 올라간 각도
NOSE = np.array([0.0, -0.800, -0.150], F) + HEAD
JAW = np.array([0.0, -0.15, -0.30], F) + HEAD           # 턱이 돌아가는 축
EAR_A = np.array([0.46, 0.06, 0.38], F) + HEAD
EAR_B = np.array([0.76, 0.02, 0.98], F) + HEAD
ARM = np.array([[0.29, -0.30, 1.30], [0.265, -0.43, 0.80], [0.235, -0.60, 0.25], [0.235, -0.88, 0.09]], F)
SPINE = np.array([[0, 0.48, 0.40], [0, 0.38, 0.92], [0, 0.13, 1.34], [0, -0.10, 1.66], [0, -0.19, 1.93], [0, -0.22, 2.66]], F)
SPINE_BONES = ["hips", "spine", "chest", "neck", "head"]
COLLAR_C, COLLAR_SLOPE = np.array([0, -0.15, 1.69], F), 0.36
TAIL_N, TAIL_LEN, TAIL_Y0, TAIL_Z = 12, 2.75, 0.80, 0.30


# ------------------------------------------------------------------ 1. 모양을 정하는 거리 함수
def norm(v):
    return np.sqrt((v * v).sum(-1))


def unit(v):
    return v / np.maximum(norm(v), 1e-9)[..., None]


def sstep(a, b, x):
    t = np.clip((x - a) / (b - a), 0, 1)
    return t * t * (3 - 2 * t)


def ell(p, c, r):
    """타원체까지의 거리(근삿값)."""
    q = p - np.asarray(c, F)
    r = np.asarray(r, F)
    k0, k1 = norm(q / r), norm(q / (r * r))
    return np.where(k0 < 1e-3, -r.min(), k0 * (k0 - 1) / np.maximum(k1, 1e-6))


def cap(p, a, b, ra, rb):
    """양 끝 굵기가 다른 캡슐."""
    a, b = np.asarray(a, F), np.asarray(b, F)
    ba = b - a
    t = np.clip(((p - a) @ ba) / (ba @ ba), 0, 1)
    return norm(p - a - t[:, None] * ba) - (ra + (rb - ra) * t)


def smin(a, b, k):
    """두 모양을 찰흙처럼 부드럽게 잇는다."""
    h = np.maximum(k - np.abs(a - b), 0) / k
    return np.minimum(a, b) - h * h * k * 0.25


def smax(a, b, k):
    return -smin(-a, -b, k)


def ear_frame():
    v = EAR_B - EAR_A
    L = float(np.linalg.norm(v))
    v = v / L
    w = np.array([0.34, -0.94, 0.0], F)
    w = w - v * (w @ v)
    w /= np.linalg.norm(w)
    return v, w, np.cross(v, w), L


def parts(P):
    """부위별 거리. 좌우 대칭이라 x는 절댓값만 쓴다."""
    s = P.astype(F).copy()
    s[:, 0] = np.abs(s[:, 0])
    h = s - HEAD
    d = ell(h, (0, 0.03, 0.06), (0.83, 0.68, 0.63))
    d = smin(d, ell(h, (0.45, -0.17, -0.22), (0.38, 0.37, 0.29)), 0.24)
    d = smin(d, ell(h, (0, -0.26, -0.34), (0.42, 0.36, 0.21)), 0.15)
    d = smin(d, ell(h, (0, -0.55, -0.23), (0.25, 0.21, 0.15)), 0.14)
    d = smin(d, ell(h, (0.105, -0.655, -0.255), (0.135, 0.125, 0.100)), 0.05)
    d = smin(d, cap(h, (0, -0.46, 0.08), (0, -0.69, -0.14), 0.15, 0.075), 0.14)
    d = smin(d, ell(h, (0.30, -0.38, 0.27), (0.28, 0.20, 0.13)), 0.20)
    out = {"head": d}

    v, w, u, L = ear_frame()
    q = s - EAR_A
    qu, qv, qw = q @ u, q @ v, q @ w
    t = np.clip(qv / L, -0.25, 1.0)
    R = 0.335 * np.power(np.clip(1 - np.clip(t, 0, 1), 0, 1), 0.80) + 0.052
    over = np.maximum(qv - L, 0)
    dep = R * (0.46 + 0.55 * np.clip(t, 0, 1) ** 3)
    k0 = np.sqrt((qu / R) ** 2 + (qw / dep) ** 2 + (over / 0.052) ** 2)
    outer = (k0 - 1) * dep
    outer = np.maximum(outer, -(qv + 0.22))
    Ri = np.maximum((R * 0.80 - 0.020) * sstep(1.0, 0.62, t), 0.004)
    k1 = np.sqrt((qu / Ri) ** 2 + ((qw - 0.10) / (Ri * 0.62)) ** 2)
    inner = np.maximum((k1 - 1) * Ri * 0.62, np.maximum(0.02 - qv, qv - L * 0.96))
    out["ear"] = smax(outer, -inner, 0.02)

    d = cap(s, (0, 0.00, 1.32), (0, -0.18, 1.95), 0.52, 0.47)
    d = smin(d, ell(s, (0, -0.15, 1.24), (0.54, 0.47, 0.58)), 0.25)
    d = smin(d, ell(s, (0, -0.42, 1.36), (0.38, 0.25, 0.36)), 0.20)
    d = smin(d, cap(s, (0, 0.22, 1.32), (0, 0.50, 0.70), 0.47, 0.65), 0.25)
    d = smin(d, ell(s, (0, 0.45, 0.62), (0.78, 0.65, 0.62)), 0.20)
    out["torso"] = d

    d = cap(s, ARM[0], ARM[1], 0.27, 0.185)
    d = smin(d, cap(s, ARM[1], ARM[2], 0.18, 0.140), 0.08)
    d = smin(d, ell(s, (0.240, -0.71, 0.145), (0.205, 0.25, 0.145)), 0.08)
    for dx in (-0.105, -0.035, 0.035, 0.105):
        d = smin(d, ell(s, (0.240 + dx * 1.12, -0.890 + abs(dx) * 0.45, 0.100), (0.057, 0.090, 0.092)), 0.025)
    out["arm"] = d

    out["haunch"] = ell(s, (0.56, 0.20, 0.50), (0.33, 0.56, 0.48))
    d = cap(s, (0.62, 0.02, 0.14), (0.62, -0.42, 0.125), 0.15, 0.14)
    d = smin(d, ell(s, (0.62, -0.46, 0.12), (0.185, 0.19, 0.12)), 0.06)
    for dx in (-0.105, -0.035, 0.035, 0.105):
        d = smin(d, ell(s, (0.62 + dx, -0.60 + abs(dx) * 0.45, 0.085), (0.052, 0.085, 0.078)), 0.025)
    out["foot"] = d
    return out


def body_sdf(P, g=None):
    g = g or parts(P)
    z = P[:, 2]
    s = P.copy()
    s[:, 0] = np.abs(s[:, 0])
    top = smin(g["head"], g["ear"], 0.07)
    d = smin(top, g["torso"], 0.16)
    d = smin(d, g["haunch"], 0.12)
    d = smin(d, g["foot"], 0.07)
    k = 0.015 + 0.16 * sstep(0.72, 1.15, z)
    d = smin(d, g["arm"], k)
    h = s - HEAD
    d = smax(d, -ell(h, (0, -0.44, -0.415), (0.195, 0.27, 0.125)), 0.03)      # 입 안
    d = smax(d, -(norm(s - EYE) - (EYE_R + 0.010)), 0.05)                       # 눈구멍
    return smax(d, -z, 0.05)                                                     # 바닥은 평평하게


# ------------------------------------------------------------------ 2. 거리 함수를 메시로
def surface_nets(vol, org, H):
    neg = vol < 0
    nx, ny, nz = vol.shape
    acc = np.zeros((nx - 1, ny - 1, nz - 1, 3), F)
    cnt = np.zeros((nx - 1, ny - 1, nz - 1), F)
    quads = []
    for ax in range(3):
        a = np.moveaxis(vol, ax, 0)
        n = np.moveaxis(neg, ax, 0)
        cross = n[:-1] != n[1:]
        idx = np.argwhere(cross)
        f0, f1 = a[:-1][cross], a[1:][cross]
        t = f0 / (f0 - f1)
        order = [ax, (ax + 1) % 3, (ax + 2) % 3]
        full = np.zeros((len(idx), 3), int)
        rest = [i for i in range(3) if i != ax]
        full[:, ax], full[:, rest[0]], full[:, rest[1]] = idx[:, 0], idx[:, 1], idx[:, 2]
        pos = full.astype(F)
        pos[:, ax] += t
        b, c = order[1], order[2]
        for db, dc in ((0, 0), (1, 0), (0, 1), (1, 1)):
            cell = full.copy()
            cell[:, b] -= db
            cell[:, c] -= dc
            ok = ((cell >= 0) & (cell < np.array(acc.shape[:3]))).all(1)
            np.add.at(acc, tuple(cell[ok].T), pos[ok])
            np.add.at(cnt, tuple(cell[ok].T), 1)
        flip = n[:-1][cross]
        ok = (full[:, b] > 0) & (full[:, c] > 0) & (full[:, b] < vol.shape[b] - 1) & (full[:, c] < vol.shape[c] - 1)
        full, flip = full[ok], flip[ok]
        ring = []
        for db, dc in ((0, 0), (1, 0), (1, 1), (0, 1)):
            cell = full.copy()
            cell[:, b] -= db
            cell[:, c] -= dc
            ring.append(cell)
        ring = np.stack(ring, 1)
        ring[~flip] = ring[~flip][:, ::-1]
        quads.append(ring)
    used = cnt > 0
    ids = -np.ones(cnt.shape, int)
    ids[used] = np.arange(used.sum())
    V = acc[used] / cnt[used][:, None] * H + np.asarray(org, F)
    Q = np.concatenate([ids[q[..., 0], q[..., 1], q[..., 2]] for q in quads])
    return V.astype(F), Q


def grad(f, P, e=0.006):
    g = np.stack([f(P + np.eye(3, dtype=F)[i] * e) - f(P - np.eye(3, dtype=F)[i] * e) for i in range(3)], -1)
    return g / (2 * e)


def edges_of(Q):
    E = np.concatenate([Q[:, [0, 1]], Q[:, [1, 2]], Q[:, [2, 3]], Q[:, [3, 0]]])
    return np.unique(np.sort(E, 1), axis=0)


def smooth(A, E, n, k=0.5):
    """이웃한 꼭짓점끼리 값을 섞어 매끈하게 만든다."""
    A = A.astype(np.float64)
    cnt = np.bincount(E.ravel(), minlength=len(A)).astype(float)
    for _ in range(n):
        S = np.zeros_like(A)
        for j in range(A.shape[1]):
            S[:, j] = np.bincount(E[:, 0], A[E[:, 1], j], len(A)) + np.bincount(E[:, 1], A[E[:, 0], j], len(A))
        A = A * (1 - k) + k * S / np.maximum(cnt, 1)[:, None]
    return A.astype(F)


def mesh_sdf(f, lo, hi, H, relax=6):
    lo, hi = np.asarray(lo, F), np.asarray(hi, F)
    n = np.ceil((hi - lo) / H).astype(int) + 1
    ax = [lo[i] + H * np.arange(n[i]) for i in range(3)]
    G = np.stack(np.meshgrid(*ax, indexing="ij"), -1).reshape(-1, 3).astype(F)
    vol = np.concatenate([f(c) for c in np.array_split(G, max(1, len(G) // 400000))]).reshape(n)
    V, Q = surface_nets(vol, lo, H)
    E = edges_of(Q)
    for i in range(relax + 2):
        if i < relax:
            V = smooth(V, E, 1, 0.5)
        for _ in range(2):
            g = grad(f, V)
            m = np.maximum(norm(g), 0.3)
            V = V - np.clip(f(V) / m, -H, H)[:, None] * (g / m[:, None])
    return V, Q, E


# ------------------------------------------------------------------ 3. 잡티(노이즈)와 색
def vnoise(P, seed=0):
    """부드러운 3차원 잡티. 0~1."""
    i = np.floor(P).astype(np.int64)
    f = (P - i).astype(F)
    f = f * f * (3 - 2 * f)
    out = np.zeros(len(P), F)
    for c in range(8):
        o = np.array([c & 1, c >> 1 & 1, c >> 2 & 1])
        j = i + o
        n = (j[:, 0] * 374761393 + j[:, 1] * 668265263 + j[:, 2] * 1274126177 + seed * 1442695040) & 0xFFFFFFFF
        n = ((n ^ (n >> 13)) * 1274126177) & 0xFFFFFFFF
        r = ((n ^ (n >> 16)) & 0xFFFF).astype(F) / 65535
        out += r * np.prod(np.where(o, f, 1 - f), -1)
    return out


def hexcol(h):
    return np.array([int(h[i:i + 2], 16) for i in (1, 3, 5)], F) / 255


BLACK, SOOT, WHITE = map(hexcol, ("#1B191F", "#26232A", "#F4EFE8"))
PINK, SKIN, RIM = map(hexcol, ("#E9A7A3", "#C9635E", "#7A646B"))
BODY_, JAW_, LID_, TAIL_ = 0, 1, 2, 3


def mix(a, b, t):
    return a + (b - a) * np.asarray(t)[..., None]


MOUTH = []      # 입선이 지나가는 점들(얼굴을 만들기 전에 채운다)


def mouth_path():
    """코 밑에서 내려와 양쪽 볼로 갈라지는 ω 모양 입선."""
    mid = HEAD + np.array([0, -0.72, -0.318], F)
    lines = []
    for sx in (1, -1):
        side = [puff(math.radians(a), math.radians(-50 + 16 * sstep(20, 85, a)), sx) for a in np.linspace(-40, 82, 18)]
        line = snap(np.array([mid] + side), 0.020)
        line[0][0] = 0
        lines.append(line)
    line = snap(np.linspace(NOSE + np.array([0, 0.0, -0.05], F), mid, 9), 0.020)
    line[:, 0] = 0
    lines.append(line)
    MOUTH[:] = [np.concatenate(lines)]
    return lines


def coat(P, N, part, aux):
    """턱시도 무늬. 색(RGB)과 털 길이 비율(0=맨살, 1=온전한 털)을 돌려준다."""
    x, y, z = np.abs(P[:, 0]), P[:, 1], P[:, 2]
    wob = vnoise(P * 3.1, 1) - 0.5
    fine = vnoise(P * 11.0, 2) - 0.5
    edge = wob * 0.13 + fine * 0.045
    g = parts(P)
    s = np.stack([x, y, z], -1)
    h = s - HEAD
    hx, hy, hz = h[:, 0], h[:, 1], h[:, 2]
    is_head = (np.minimum(g["head"], g["ear"]) < g["torso"] + 0.02) & (z > 1.65) & (part != TAIL_)
    fur = np.ones(len(P), F)
    col = mix(np.broadcast_to(BLACK, P.shape), SOOT, vnoise(P * 1.9, 4))

    # 몸: 하얀 셔츠(가슴·배)와 흰 장갑·양말
    wide = 0.27 + 0.13 * sstep(1.75, 1.35, z) - 0.10 * sstep(1.1, 0.7, z)
    shirt = sstep(0.02, -0.02, x - wide + edge) * sstep(-0.14, -0.26, y + edge)
    shirt = np.maximum(shirt, sstep(0.02, -0.02, x - 0.42 + edge) * sstep(0.10, -0.02, y) * sstep(0.95, 0.85, z))
    on_arm = (g["arm"] < g["haunch"]) & (g["arm"] < g["foot"]) & (g["arm"] < g["torso"] + 0.01)
    glove = sstep(0.02, -0.02, z - 0.60 + edge * 1.3)
    shirt = np.where(on_arm, np.maximum(glove, shirt * sstep(0.95, 1.10, z)), shirt)
    on_foot = (g["foot"] < g["arm"]) & (g["foot"] < 0.05)
    shirt = np.maximum(shirt, on_foot * sstep(0.02, -0.02, y + 0.20 + edge) * sstep(0.34, 0.28, z))
    col = mix(col, WHITE, shirt)

    # 얼굴: 흰 주둥이와 이마로 뾰족하게 올라가는 줄
    snout = ell(h, (0.05, -0.61, -0.33), (0.29, 0.36, 0.20)) + edge * 0.45
    blaze = hx - 0.105 * sstep(0.34, -0.16, hz) + 0.012 + edge * 0.22
    blaze = np.where((hy < -0.25) & (hz < 0.36), blaze, 1.0)
    chin = hz + 0.42 + 0.30 * np.clip(hx - 0.20, 0, 1) + edge * 0.5
    white = np.maximum.reduce([sstep(0.015, -0.015, snout), sstep(0.012, -0.012, blaze),
                               sstep(0.02, -0.02, chin) * sstep(0.33, 0.28, hx + edge) * sstep(-0.10, -0.20, hy)])
    H = mix(mix(np.broadcast_to(BLACK, P.shape), SOOT, vnoise(P * 1.9, 4)), WHITE, white)
    eye_d = norm(s - EYE) - EYE_R
    H = mix(H, BLACK, sstep(0.075, 0.045, eye_d))
    fur = np.where(is_head, fur * (0.12 + 0.88 * sstep(0.01, 0.09, eye_d)), fur)

    # 귀: 바깥은 검정, 안쪽은 분홍 맨살
    v, w, u, L = ear_frame()
    q = s - EAR_A
    qu, qv, qw = q @ u, q @ v, q @ w
    sN = N.copy()
    sN[:, 0] *= np.sign(P[:, 0])
    ear = g["ear"] < g["head"] - 0.005
    H = np.where(ear[:, None], BLACK, H)
    R = 0.335 * np.power(np.clip(1 - np.clip(qv / L, 0, 1), 0, 1), 0.80) + 0.052
    inside = sstep(0.05, 0.35, sN @ w) * sstep(0.95, 0.72, np.abs(qu) / R) * sstep(-0.02, 0.05, qv) * (qw < 0.12)
    inside = np.where(ear | (g["ear"] < 0.01), inside, 0) * sstep(0.86, 0.70, qv / L)
    H = mix(H, mix(PINK, SOOT, sstep(0.35, 0.95, np.abs(qu) / R) * 0.7), inside)
    fur = fur * (1 - inside)
    col = np.where(is_head[:, None], H, col)

    # 입 안쪽은 맨살
    cav = -ell(h, (0, -0.44, -0.415), (0.200, 0.275, 0.130))
    mouth = np.where(part == BODY_, sstep(-0.004, 0.004, cav), 0) * sstep(-0.515, -0.475, hz)      # 목 쪽 벽은 흰 털로
    col = mix(col, SKIN * 0.5, mouth)
    fur = fur * (1 - mouth)
    nose_d = norm((s - NOSE) / np.array([1.0, 1.0, 0.8], F))
    fur = fur * (0.25 + 0.75 * sstep(0.07, 0.17, nose_d))
    near = (norm(s - (HEAD + np.array([0.08, -0.72, -0.30], F))) < 0.26) & (part == BODY_)
    if near.any():
        md = np.full(len(P), 1.0, F)
        md[near] = np.sqrt(((P[near][:, None] - MOUTH[0][None]) ** 2).sum(-1).min(1))
        fur = fur * (0.22 + 0.78 * sstep(0.022, 0.075, md))

    # 발바닥
    sole = sstep(0.035, 0.010, z) * ((g["arm"] < 0.03) | (g["foot"] < 0.03))
    fur = fur * (1 - 0.7 * sole)

    # 턱
    j = part == JAW_
    jt = sstep(0.35, 0.6, N[:, 2])
    col = np.where(j[:, None], mix(np.broadcast_to(WHITE, P.shape), SKIN * 0.6, jt), col)
    fur = np.where(j, 1 - jt, fur)

    # 눈꺼풀: 감은 눈이 검은 털 위에서도 보이도록 위 꺼풀 끝에만 가는 선을 두른다(아래 꺼풀은 aux에 10을 더해 구분)
    li = part == LID_
    low = aux > 5
    la = aux - 10.0 * low
    lc = mix(np.broadcast_to(BLACK, P.shape), RIM, sstep(0.050, 0.030, la) * np.where(low, 0.10, 1.0))
    col = np.where(li[:, None], lc, col)
    fur = np.where(li, sstep(0.045, 0.17, la), fur)

    # 꼬리 끝은 흰색
    ta = part == TAIL_
    t = (y - TAIL_Y0) / TAIL_LEN
    col = np.where(ta[:, None], mix(col, WHITE, sstep(0.865, 0.885, t + edge * 0.25)), col)
    fur = np.where(ta, 1, fur)
    return np.clip(col * (1 + fine[:, None] * 0.05), 0, 1), np.clip(fur, 0, 1)


# ------------------------------------------------------------------ 4. 따로 만드는 조각들
class Piece:
    """꼭짓점·면·부위 번호를 모아 두는 상자."""

    def __init__(self, V, faces, part=0, aux=1.0, bones=None):
        self.V = np.asarray(V, F).reshape(-1, 3)
        self.faces = [tuple(f) for f in faces]
        self.part = np.full(len(self.V), part)
        self.aux = np.broadcast_to(np.asarray(aux, F), len(self.V)).copy()
        self.bones = bones or {}


def grid_faces(nu, nv, wrap=False):
    out = []
    for i in range(nv - 1):
        for j in range(nu if wrap else nu - 1):
            a, b = i * nu + j, i * nu + (j + 1) % nu
            out.append((a, b, b + nu, a + nu))
    return out


def rot(axis, a):
    return np.array(Matrix.Rotation(a, 3, axis), F)


def eye_basis(sx):
    """눈의 방향: 바깥으로 살짝 돌아가고(yaw), 눈꼬리가 올라간다(roll)."""
    return rot("Z", EYE_YAW * sx) @ rot("Y", -EYE_ROLL * sx)


def lid(sx, upper):
    """눈알을 덮는 얇은 반구 껍질. 테두리가 원이라 돌리기만 하면 깜빡인다."""
    nu, rows = 30, []
    r_out, r_in = EYE_R + 0.026, EYE_R + 0.006
    prof = [(r_in, 40, 0.30), (r_in, 12, 0.10), (r_in, 2.0, 0.0), ((r_in + r_out) / 2, -0.8, 0.0), (r_out, 1.6, 0.0)]
    prof += [(r_out, 1.6 + 122 * (i / 14) ** 1.15, i / 14) for i in range(1, 15)]
    for r, lat, a in prof:
        th = math.radians(lat)
        for j in range(nu):
            u = math.radians(-89 + 178 * j / (nu - 1))
            # X축을 지나는 자오선: 테두리(lat=0)는 수평면 위의 반원
            rows.append((r * math.sin(u), -r * math.cos(u) * math.cos(th), r * math.cos(u) * math.sin(th), a))
    A = np.array(rows, F)
    P = A[:, :3]
    if not upper:
        P = P * np.array([1, 1, -1], F)
    c = EYE * np.array([sx, 1, 1], F)
    P = P @ eye_basis(sx).T + c
    f = grid_faces(nu, len(prof))
    if not upper:
        f = [q[::-1] for q in f]
    n = f"lid{'U' if upper else 'D'}_{'L' if sx > 0 else 'R'}"
    return Piece(P, f, LID_, A[:, 3] + (0 if upper else 10), {n: np.ones(len(P))})


def tail_piece():
    ns, nr = 18, 50
    rows, aux = [], []
    for i in range(nr):
        t = i / (nr - 1)
        y = TAIL_LEN * t
        r = 0.165 - 0.045 * t
        end = TAIL_LEN - y
        if end < 0.13:
            r *= math.sqrt(max(0.0, 1 - ((0.13 - end) / 0.13) ** 2)) + 0.02
        for j in range(ns):
            a = 2 * math.pi * j / ns
            rows.append((r * math.cos(a), TAIL_Y0 + y, TAIL_Z + r * math.sin(a)))
            aux.append(t)
    f = [q[::-1] for q in grid_faces(ns, nr, True)] + [tuple((nr - 1) * ns + j for j in range(ns))[::-1]]
    V = np.array(rows, F)
    s = np.array(aux) * TAIL_N - 0.5
    B = {}
    for k in range(TAIL_N):
        w = np.clip(1 - np.abs(s - k), 0, 1)
        if k == 0:
            w = np.where(s < 0, 1, w)
        if k == TAIL_N - 1:
            w = np.where(s > k, 1, w)
        B[f"tail_{k + 1:02d}"] = w
    return Piece(V, f, TAIL_, aux, B)


def jaw_sdf(P):
    h = P - HEAD
    d = ell(h, (0, -0.442, -0.412), (0.208, 0.268, 0.122))
    return smax(d, -ell(h, (0, -0.44, -0.292), (0.140, 0.215, 0.074)), 0.03)


def tube(path, radii, ns=8, close=False):
    """점들을 잇는 관."""
    path = np.asarray(path, F)
    n = len(path)
    T = np.gradient(path, axis=0) if not close else np.roll(path, -1, 0) - np.roll(path, 1, 0)
    T = unit(T)
    up = np.array([0.03, 0.05, 1.0], F)
    A = unit(np.cross(T, up))
    B = np.cross(T, A)
    a = np.linspace(0, 2 * np.pi, ns, endpoint=False)
    r = np.broadcast_to(np.asarray(radii, F), n)
    V = path[:, None] + r[:, None, None] * (np.cos(a)[None, :, None] * A[:, None] + np.sin(a)[None, :, None] * B[:, None])
    f = grid_faces(ns, n, True)
    if close:
        f += [((n - 1) * ns + j, (n - 1) * ns + (j + 1) % ns, (j + 1) % ns, j) for j in range(ns)]
    else:
        f += [tuple(range(ns))[::-1], tuple((n - 1) * ns + j for j in range(ns))]
    return V.reshape(-1, 3), f


def ball(c, r, R=None, nu=16, nv=10):
    V, r = [], np.asarray(r, F)
    for i in range(nv + 1):
        th = math.pi * i / nv
        for j in range(nu):
            a = 2 * math.pi * j / nu
            V.append((math.sin(th) * math.cos(a), math.sin(th) * math.sin(a), math.cos(th)))
    V = np.array(V, F) * r
    if R is not None:
        V = V @ np.asarray(R, F).T
    return V + np.asarray(c, F), [q[::-1] for q in grid_faces(nu, nv + 1, True)]


# ------------------------------------------------------------------ 5. 뼈 무게, 털 길이, 털 방향
def chain_weights(P, pts, names):
    """꺾은선 위의 가장 가까운 위치로 이웃한 뼈 두 개에 무게를 나눈다."""
    best, par = np.full(len(P), 1e9), np.zeros(len(P))
    for i in range(len(pts) - 1):
        a, b = pts[i], pts[i + 1]
        t = np.clip((P - a) @ (b - a) / ((b - a) @ (b - a)), 0, 1)
        d = norm(P - a - t[:, None] * (b - a))
        k = d < best
        best, par = np.where(k, d, best), np.where(k, i + t, par)
    s = np.clip(par - 0.5, 0, len(names) - 1)
    return {n: np.clip(1 - np.abs(s - i), 0, 1) for i, n in enumerate(names)}, par


def body_weights(V, E):
    g = parts(V)
    s = V.copy()
    s[:, 0] = np.abs(s[:, 0])
    left = V[:, 0] >= 0
    keys = list(g)
    D = np.stack([g[k] for k in keys], -1)
    M = np.exp(-(D - D.min(1, keepdims=True)) / 0.035)
    M /= M.sum(1, keepdims=True)
    m = dict(zip(keys, M.T))
    names = {}

    def add(n, w):
        names[n] = names.get(n, 0) + w

    def side(n, w):
        add(n + "_L", np.where(left, w, 0))
        add(n + "_R", np.where(left, 0, w))

    tw, _ = chain_weights(s * np.array([0, 1, 1], F), SPINE, SPINE_BONES)
    for n, w in tw.items():
        add(n, w * m["torso"])
    add("head", m["head"])
    v, w, u, L = ear_frame()
    t = (s - EAR_A) @ v / L
    k = sstep(-0.05, 0.22, t)
    add("head", m["ear"] * (1 - k))
    side("ear1", m["ear"] * k * (1 - sstep(0.35, 0.75, t)))
    side("ear2", m["ear"] * k * sstep(0.35, 0.75, t))
    aw, par = chain_weights(s, ARM, ["arm1", "arm2", "paw"])
    top = 1 - sstep(0.0, 0.55, par)
    add("chest", m["arm"] * top * 0.85)
    for n, w in aw.items():
        side(n, m["arm"] * w * (1 - top * 0.85))
    side("haunch", m["haunch"])
    side("foot", m["foot"])
    order = list(names)
    W = smooth(np.stack([names[n] for n in order], -1), E, 7, 0.5)
    W = np.where(W < 0.01, 0, W)
    return {n: W[:, i] / W.sum(1) for i, n in enumerate(order)}


def fur_length(P, part, aux):
    s = P.copy()
    s[:, 0] = np.abs(s[:, 0])
    g = parts(P)
    h = s - HEAD
    face = norm((h - np.array([0.12, -0.60, -0.10], F)) * np.array([0.9, 0.9, 1.0], F))
    lh = 0.040 + 0.105 * sstep(0.22, 0.85, face) + 0.075 * sstep(0.55, 0.85, h[:, 0]) * sstep(0.05, -0.25, h[:, 2])
    lt = 0.150 + 0.090 * sstep(-0.15, -0.45, P[:, 1]) * sstep(0.85, 1.2, P[:, 2])
    la = 0.055 + 0.075 * sstep(0.35, 1.0, P[:, 2])
    k = np.array([lh, np.full(len(P), 0.042), lt, la, np.full(len(P), 0.135), np.full(len(P), 0.055)]).T
    D = np.stack([g[n] for n in ("head", "ear", "torso", "arm", "haunch", "foot")], -1)
    M = np.exp(-(D - D.min(1, keepdims=True)) / 0.05)
    L = (k * M).sum(1) / M.sum(1)
    band = np.abs((P - COLLAR_C) @ unit(np.array([0, -COLLAR_SLOPE, 1.0], F)))
    neck = g["torso"] < np.minimum(g["head"], g["arm"]) + 0.02
    L = np.where(neck, L * (0.24 + 0.76 * sstep(0.045, 0.20, band)), L)
    L = np.where(part == JAW_, 0.050, L)
    L = np.where(part == LID_, 0.036, L)
    t = aux
    return np.where(part == TAIL_, 0.15 + 0.10 * sstep(0.0, 0.35, t) - 0.04 * sstep(0.8, 1.0, t), L).astype(F)


def fur_flow(P, N, part):
    """털이 눕는 방향(표면을 따라)."""
    s = P.copy()
    sx = np.where(P[:, 0] >= 0, 1, -1).astype(F)
    s[:, 0] = np.abs(s[:, 0])
    g = parts(P)
    away = unit(s - (NOSE + np.array([0, -0.05, 0.02], F)))
    away = away + np.array([0.15, 0.25, -0.25], F) * sstep(0.3, 0.8, s[:, 0])[:, None]
    v = ear_frame()[0]
    one = np.ones((len(P), 1), F)
    chestf = sstep(-0.1, -0.4, P[:, 1])[:, None]
    flows = [away, one * v, np.array([0.05, 0.35, -1.0], F) * one * (1 - chestf) + np.array([0.0, -0.05, -1.0], F) * chestf,
             one * np.array([0, -0.05, -1.0], F), one * np.array([0.05, 0.45, -0.8], F), one * np.array([0, -1.0, -0.15], F)]
    D = np.stack([g[n] for n in ("head", "ear", "torso", "arm", "haunch", "foot")], -1)
    M = np.exp(-(D - D.min(1, keepdims=True)) / 0.06)
    M /= M.sum(1, keepdims=True)
    f = sum(M[:, i:i + 1] * unit(flows[i] * 1.0) for i in range(6))
    f[:, 0] *= sx
    f = np.where((part == TAIL_)[:, None], np.array([0, 1.0, 0], F), f)
    f = np.where((part == JAW_)[:, None], np.array([0, 0.75, -0.65], F), f)
    f = f - N * (f * N).sum(1, keepdims=True)
    return unit(f).astype(F)


def occlusion(f, V, N, Lf):
    """주변이 얼마나 막혀 있는지(0=어둡다, 1=트였다)."""
    rng = np.random.default_rng(3)
    dirs = unit(rng.normal(size=(20, 3)).astype(F))
    occ = np.zeros(len(V), F)
    base = V + N * (Lf * 0.6 + 0.02)[:, None]
    for d in dirs:
        d = unit(N * 1.05 + d)
        vis = np.ones(len(V), F)
        for t in (0.06, 0.13, 0.24, 0.42, 0.70):
            vis = np.minimum(vis, np.clip(f(base + d * t) / (t * 0.42) + 0.15, 0, 1))
        occ += vis
    return occ / len(dirs)


# ------------------------------------------------------------------ 6. 블렌더 물체로 옮기기
def make_object(name, piece_or_V, faces=None, weights=None, mats=()):
    V = piece_or_V
    me = bpy.data.meshes.new(name)
    me.from_pydata(np.asarray(V, float).tolist(), [], [tuple(int(i) for i in f) for f in faces])
    me.validate()
    me.shade_smooth()
    ob = bpy.data.objects.new(name, me)
    bpy.context.scene.collection.objects.link(ob)
    for m in mats:
        me.materials.append(m)
    for n, w in (weights or {}).items():
        vg = ob.vertex_groups.new(name=n)
        w = np.asarray(w)
        q = np.round(w, 3)
        for val in np.unique(q[q > 0]):
            vg.add(np.nonzero(q == val)[0].tolist(), float(val), "REPLACE")
    return ob


def principled(name, color=None, rough=0.6, **kw):
    m = bpy.data.materials.new(name)
    m.use_nodes = True
    b = next(n for n in m.node_tree.nodes if n.type == "BSDF_PRINCIPLED")
    b.inputs["Roughness"].default_value = rough
    if color is not None:
        lin = np.where(color <= 0.04045, color / 12.92, ((color + 0.055) / 1.055) ** 2.4)
        b.inputs["Base Color"].default_value = (*map(float, lin), 1)
        m.diffuse_color = (*map(float, lin), 1)
    for k, v in kw.items():
        b.inputs[k.replace("_", " ")].default_value = v
    return m, b


def link_image(mat, bsdf, socket, img, channel=None):
    nt = mat.node_tree
    t = nt.nodes.new("ShaderNodeTexImage")
    t.image = img
    if channel is None:
        nt.links.new(t.outputs["Color"], bsdf.inputs[socket])
    else:
        sep = nt.nodes.new("ShaderNodeSeparateColor")
        nt.links.new(t.outputs["Color"], sep.inputs[0])
        nt.links.new(sep.outputs[channel], bsdf.inputs[socket])


def make_image(name, rgb, srgb=True):
    h, w = rgb.shape[:2]
    img = bpy.data.images.new(name, w, h, alpha=False)
    img.colorspace_settings.name = "sRGB" if srgb else "Non-Color"
    px = np.ones((h, w, 4), F)
    px[..., :3] = rgb
    img.pixels.foreach_set(px.ravel())
    img.update()
    img.pack()
    return img


def raster_uv(uv, att, size):
    """펼친 그림(UV) 위의 점 하나하나가 몸의 어디인지 계산한다."""
    K = att.shape[2]
    out = np.zeros((size, size, K), F)
    hit = np.zeros((size, size), bool)
    px = uv * size - 0.5
    lo = np.maximum(np.floor(px.min(1)).astype(int), 0)
    hi = np.minimum(np.ceil(px.max(1)).astype(int), size - 1)
    a, b, c = px[:, 0], px[:, 1], px[:, 2]
    den = (b[:, 1] - c[:, 1]) * (a[:, 0] - c[:, 0]) + (c[:, 0] - b[:, 0]) * (a[:, 1] - c[:, 1])
    for i in np.nonzero(np.abs(den) > 1e-9)[0]:
        xs = np.arange(lo[i, 0], hi[i, 0] + 1)
        ys = np.arange(lo[i, 1], hi[i, 1] + 1)[:, None]
        w0 = ((b[i, 1] - c[i, 1]) * (xs - c[i, 0]) + (c[i, 0] - b[i, 0]) * (ys - c[i, 1])) / den[i]
        w1 = ((c[i, 1] - a[i, 1]) * (xs - c[i, 0]) + (a[i, 0] - c[i, 0]) * (ys - c[i, 1])) / den[i]
        w2 = 1 - w0 - w1
        k = (w0 > -0.02) & (w1 > -0.02) & (w2 > -0.02)
        if not k.any():
            continue
        yy, xx = np.nonzero(k)
        val = w0[k][:, None] * att[i, 0] + w1[k][:, None] * att[i, 1] + w2[k][:, None] * att[i, 2]
        out[yy + lo[i, 1], xx + lo[i, 0]] = val
        hit[yy + lo[i, 1], xx + lo[i, 0]] = True
    return out, hit


def bleed(img, hit, n=12):
    """그림 조각의 경계 바깥으로 색을 번지게 해 이음매를 숨긴다."""
    for _ in range(n):
        acc = np.zeros_like(img)
        cnt = np.zeros(hit.shape, F)
        for dy, dx in ((0, 1), (0, -1), (1, 0), (-1, 0)):
            h = np.roll(hit, (dy, dx), (0, 1))
            acc += np.roll(img, (dy, dx), (0, 1)) * h[..., None]
            cnt += h
        new = ~hit & (cnt > 0)
        img[new] = acc[new] / cnt[new][:, None]
        hit = hit | new
    return img


def nose_sdf(P):
    n = P - NOSE
    n[:, 0] = np.abs(n[:, 0])
    d = ell(n, (0, 0, 0.018), (0.090, 0.056, 0.034))
    d = smin(d, ell(n, (0, 0.0, -0.022), (0.046, 0.046, 0.036)), 0.04)
    return smax(d, -ell(n, (0.050, -0.046, -0.008), (0.021, 0.030, 0.011)), 0.012)


def merge(items):
    """(꼭짓점, 면, 재질번호, 무게) 여러 개를 하나로 합친다."""
    V, faces, mat, W, off = [], [], [], {}, 0
    total = sum(len(i[0]) for i in items)
    for v, f, m, w in items:
        V.append(v)
        faces += [tuple(int(k) + off for k in q) for q in f]
        mat += [m] * len(f)
        for n, val in w.items():
            W.setdefault(n, np.zeros(total, F))[off:off + len(v)] = val
        off += len(v)
    return np.concatenate(V), faces, mat, W


def snap(P, off):
    """점을 얼굴 표면으로 끌어당긴 뒤 off만큼 띄운다."""
    f = lambda q: parts(q)["head"]
    P = np.asarray(P, F).reshape(-1, 3)
    for _ in range(8):
        g_ = grad(f, P)
        P = P - (f(P) / np.maximum((g_ * g_).sum(1), 0.1))[:, None] * g_
    return (P + unit(grad(f, P)) * off).astype(F)


def puff(phi, e, sx, off=0.0):
    """주둥이 볼록한 곳의 표면 점."""
    c, r = np.array([0.105, -0.655, -0.255], F), np.array([0.135, 0.125, 0.100], F)
    d = np.array([math.sin(phi) * math.cos(e), -math.cos(phi) * math.cos(e), math.sin(e)], F)
    p = c + d * (r + off)
    return p * np.array([sx, 1, 1], F) + HEAD


BONES = {
    "root": ((0, 0.45, 0.0), (0, 0.45, 0.25), None),
    "hips": (SPINE[0], SPINE[1], "root"), "spine": (SPINE[1], SPINE[2], "hips"),
    "chest": (SPINE[2], SPINE[3], "spine"), "neck": (SPINE[3], SPINE[4], "chest"),
    "head": (SPINE[4], SPINE[5], "neck"),
    "jaw": (JAW, HEAD + np.array([0, -0.66, -0.42], F), "head"),
    "tongue1": (HEAD + np.array([0, -0.29, -0.345], F), HEAD + np.array([0, -0.48, -0.345], F), "jaw"),
    "tongue2": (HEAD + np.array([0, -0.48, -0.345], F), HEAD + np.array([0, -0.66, -0.345], F), "tongue1"),
    "bell": ((0, -0.80, 1.47), (0, -0.80, 1.30), "chest"),
}
for _s, _x in (("L", 1), ("R", -1)):
    _m = np.array([_x, 1, 1], F)
    _e = EYE * _m
    _f = eye_basis(_x) @ np.array([0, -1, 0], F)
    BONES.update({
        f"ear1_{_s}": (EAR_A * _m, (EAR_A * 0.55 + EAR_B * 0.45) * _m, "head"),
        f"ear2_{_s}": ((EAR_A * 0.55 + EAR_B * 0.45) * _m, EAR_B * _m, f"ear1_{_s}"),
        f"eye_{_s}": (_e, _e + _f * 0.3, "head"),
        f"lidU_{_s}": (_e, _e + _f * 0.3, "head"),
        f"lidD_{_s}": (_e, _e + _f * 0.3, "head"),
        f"whisk_{_s}": (HEAD + np.array([0.13, -0.62, -0.25], F) * _m, HEAD + np.array([0.5, -0.62, -0.25], F) * _m, "head"),
        f"arm1_{_s}": (ARM[0] * _m, ARM[1] * _m, "chest"),
        f"arm2_{_s}": (ARM[1] * _m, ARM[2] * _m, f"arm1_{_s}"),
        f"paw_{_s}": (ARM[2] * _m, ARM[3] * _m, f"arm2_{_s}"),
        f"haunch_{_s}": (np.array([0.50, 0.55, 0.60], F) * _m, np.array([0.62, 0.0, 0.30], F) * _m, "root"),
        f"foot_{_s}": (np.array([0.62, 0.0, 0.14], F) * _m, np.array([0.62, -0.6, 0.10], F) * _m, f"haunch_{_s}"),
    })
for _i in range(TAIL_N):
    _a, _b = TAIL_Y0 + TAIL_LEN * _i / TAIL_N, TAIL_Y0 + TAIL_LEN * (_i + 1) / TAIL_N
    BONES[f"tail_{_i + 1:02d}"] = ((0, _a, TAIL_Z), (0, _b, TAIL_Z), "hips" if _i == 0 else f"tail_{_i:02d}")


def build_rig():
    arm = bpy.data.armatures.new("CatRig")
    rig = bpy.data.objects.new("CatRig", arm)
    bpy.context.scene.collection.objects.link(rig)
    bpy.context.view_layer.objects.active = rig
    bpy.ops.object.mode_set(mode="EDIT")
    for n, (a, b, p) in BONES.items():
        e = arm.edit_bones.new(n)
        e.head, e.tail = Vector(map(float, a)), Vector(map(float, b))
        if p:
            e.parent = arm.edit_bones[p]
    bpy.ops.object.mode_set(mode="OBJECT")
    arm.display_type = "STICK"
    rig.show_in_front = True
    return rig


def bind(ob, rig, bone=None):
    if bone:
        ob.parent, ob.parent_type, ob.parent_bone = rig, "BONE", bone
        b = rig.data.bones[bone]
        M = rig.matrix_world @ b.matrix_local @ Matrix.Translation((0, b.length, 0))
        ob.matrix_parent_inverse = M.inverted()
    else:
        ob.parent = rig
        m = ob.modifiers.new("Armature", "ARMATURE")
        m.object = rig


# ------------------------------------------------------------------ 7. 부위별 조립
def build_fur(rig):
    V, Q, E = mesh_sdf(body_sdf, (-1.45, -1.40, -0.10), (1.45, 1.35, 3.60), 0.037)
    ps = [Piece(V, Q, BODY_, 1.0, body_weights(V, E))]
    J, JQ, _ = mesh_sdf(jaw_sdf, HEAD + np.array([-0.26, -0.76, -0.60], F), HEAD + np.array([0.26, -0.14, -0.22], F), 0.022, 4)
    ps.append(Piece(J, JQ, JAW_, 1.0, {"jaw": np.ones(len(J))}))
    for sx in (1, -1):
        ps += [lid(sx, True), lid(sx, False)]
    ps.append(tail_piece())
    V, faces, _, W = merge([(p.V, p.faces, 0, p.bones) for p in ps])
    part = np.concatenate([p.part for p in ps])
    aux = np.concatenate([p.aux for p in ps])

    fur, b = principled("Fur", BLACK, 0.9)
    ob = make_object("Cat_Fur", V, faces, W, [fur])
    me = ob.data
    N = np.empty(len(V) * 3, F)
    me.vertices.foreach_get("normal", N)
    N = N.reshape(-1, 3)
    L = fur_length(V, part, aux)
    flow = fur_flow(V, N, part)
    full = lambda P: np.minimum(body_sdf(P), jaw_sdf(P))
    ao = occlusion(full, V, N, L)
    ao[part == LID_] = 0.95
    for n, kind, val in (("_FURLEN", "FLOAT", L), ("_AO", "FLOAT", ao)):
        me.attributes.new(n, kind, "POINT").data.foreach_set("value", val.astype(F))
    yup = np.stack([flow[:, 0], flow[:, 2], -flow[:, 1]], -1)       # 웹(glTF)은 Y가 위쪽
    me.attributes.new("_FLOW", "FLOAT_VECTOR", "POINT").data.foreach_set("vector", yup.ravel())

    # 펼치기 → 점마다 색 계산 → 그림으로 저장
    bpy.context.view_layer.objects.active = ob
    ob.select_set(True)
    bpy.ops.object.mode_set(mode="EDIT")
    bpy.ops.mesh.select_all(action="SELECT")
    bpy.ops.uv.smart_project(angle_limit=math.radians(52), island_margin=0.004, area_weight=0.2)
    bpy.ops.object.mode_set(mode="OBJECT")
    me.calc_loop_triangles()
    nt = len(me.loop_triangles)
    tl, tv = np.empty(nt * 3, int), np.empty(nt * 3, int)
    me.loop_triangles.foreach_get("loops", tl)
    me.loop_triangles.foreach_get("vertices", tv)
    uv = np.empty(len(me.loops) * 2, F)
    me.uv_layers.active.data.foreach_get("uv", uv)
    uv = uv.reshape(-1, 2)[tl].reshape(-1, 3, 2)
    att = np.concatenate([V, N, part[:, None], aux[:, None]], 1).astype(F)[tv].reshape(-1, 3, 8)
    grid, hit = raster_uv(uv, att, TEX)
    A = grid[hit]
    col, mask = [], []
    for c in np.array_split(A, 8):
        a_, b_ = coat(c[:, :3], unit(c[:, 3:6]), np.round(c[:, 6]).astype(int), c[:, 7])
        col.append(a_)
        mask.append(b_)
    tex = np.zeros((TEX, TEX, 3), F)
    msk = np.zeros((TEX, TEX, 3), F)
    tex[hit] = np.concatenate(col)
    m = np.concatenate(mask)
    msk[hit] = np.stack([np.ones_like(m), 0.45 + 0.5 * m, np.zeros_like(m)], -1)
    link_image(fur, b, "Base Color", make_image("fur_color", bleed(tex, hit)))
    link_image(fur, b, "Roughness", make_image("fur_mask", bleed(msk, hit), False), "Green")
    bind(ob, rig)
    print(f"  털옷 메시: 꼭짓점 {len(V)}개, UV 사용률 {hit.mean():.0%}")
    return ob


def build_face(rig):
    pink, _ = principled("Nose", hexcol("#D9756F"), 0.28)
    lip, _ = principled("Lip", hexcol("#5A2E24"), 0.55)
    tong, _ = principled("Tongue", hexcol("#EE8791"), 0.35)
    tooth, _ = principled("Tooth", hexcol("#FFF9EC"), 0.3)
    pad, _ = principled("Pad", hexcol("#F09A98"), 0.45)
    on = lambda n, V: {n: np.ones(len(V))}
    it = []
    V, Q, _ = mesh_sdf(lambda P: nose_sdf(P.copy()), NOSE - 0.13, NOSE + 0.13, 0.0085, 3)
    it.append((V, Q, 0, on("head", V)))
    for line, rad in zip(mouth_path(), (np.linspace(0.013, 0.006, 19), np.linspace(0.013, 0.006, 19), 0.011)):
        V, Q = tube(line, rad)
        it.append((V, Q, 1, on("head", V)))

    V, Q = ball((0, 0, 0), (0.088, 0.200, 0.024), nu=24, nv=20)
    V[:, 2] -= 0.014 * np.exp(-(V[:, 0] / 0.018) ** 2) * (V[:, 2] > 0)
    V = V + HEAD + np.array([0, -0.470, -0.345], F)
    y = V[:, 1] - HEAD[1]
    w1, w2 = sstep(-0.30, -0.42, y), sstep(-0.44, -0.58, y)
    it.append((V, Q, 2, {"jaw": 1 - w1, "tongue1": w1 * (1 - w2), "tongue2": w1 * w2}))
    for sx in (1, -1):
        for n, base, dz, L in (("head", (0.085, -0.655, -0.318), -1, 0.085), ("jaw", (0.068, -0.630, -0.352), 1, 0.050)):
            c = HEAD + np.array(base, F) * np.array([sx, 1, 1], F)
            t = np.linspace(0, 1, 6)
            V, Q = tube([c + np.array([0, 0.02 * k * k, dz * L * k], F) for k in t], 0.016 * (1 - t) ** 0.7 + 0.001)
            it.append((V, Q, 3, on(n, V)))
        n = "paw_" + ("L" if sx > 0 else "R")
        V, Q = ball((0.24 * sx, -0.70, 0.004), (0.098, 0.082, 0.040))
        V[:, 1] += 0.03 * np.cos((V[:, 0] - 0.24 * sx) * 30) * (V[:, 1] < -0.70)
        it.append((V, Q, 4, on(n, V)))
        for dx in (-0.118, -0.040, 0.040, 0.118):
            V, Q = ball((0.24 * sx + dx, -0.900 + abs(dx) * 0.42, 0.010), (0.037, 0.050, 0.034), nu=12, nv=8)
            it.append((V, Q, 4, on(n, V)))
    V, faces, mat, W = merge(it)
    ob = make_object("Cat_Face", V, faces, W, [pink, lip, tong, tooth, pad])
    ob.data.polygons.foreach_set("material_index", mat)
    bind(ob, rig)

    # 수염
    it = []
    rng = np.random.default_rng(5)
    for sx in (1, -1):
        for i, (phi, e, up, L) in enumerate(((48, 22, 0.16, 0.70), (62, 6, 0.03, 0.82), (50, -10, -0.10, 0.80), (66, -26, -0.22, 0.66))):
            p = puff(math.radians(phi), math.radians(e), sx, -0.01)
            d = np.array([sx * 1.0, -0.22, up], F)
            t = np.linspace(0, 1, 12)[:, None]
            path = p + d / np.linalg.norm(d) * L * t + np.array([0, 0.24, -0.10 - 0.03 * i], F) * t ** 2 + rng.normal(0, 0.004, 3) * t
            V, Q = tube(path, 0.0068 * (1 - t[:, 0]) ** 0.8 + 0.0012, 5)
            it.append((V, Q, 0, on("whisk_" + ("L" if sx > 0 else "R"), V)))
        for i in range(2):
            p = HEAD + np.array([sx * (0.27 + 0.09 * i), -0.56 + 0.03 * i, 0.33 + 0.01 * i], F)
            t = np.linspace(0, 1, 9)[:, None]
            path = p + np.array([sx * (0.05 + 0.11 * i), -0.10, 0.27 - 0.04 * i], F) * t + np.array([sx * 0.10, 0.10, -0.04], F) * t ** 2
            V, Q = tube(path, 0.0050 * (1 - t[:, 0]) ** 0.8 + 0.001, 5)
            it.append((V, Q, 0, on("head", V)))
    V, faces, _, W = merge(it)
    white, _ = principled("Whisker", hexcol("#FFFDF6"), 0.35)
    bind(make_object("Cat_Whiskers", V, faces, W, [white]), rig)


def build_eyes(rig):
    n = 512
    yy, xx = np.mgrid[0:n, 0:n].astype(F) / (n - 1) * 2 - 1
    r, a = np.sqrt(xx * xx + yy * yy), np.arctan2(yy, xx)
    fib = vnoise(np.stack([np.cos(a) * 9, np.sin(a) * 9, r * 1.5], -1).reshape(-1, 3), 7).reshape(n, n)
    c = mix(hexcol("#F2B632"), hexcol("#7FAE3C"), sstep(0.25, 0.72, r + (fib - 0.5) * 0.25))
    c = c * (0.72 + 0.55 * fib)[..., None]
    c = mix(c, hexcol("#22351B"), sstep(0.74, 0.90, r))
    c = mix(c, hexcol("#0A0706"), sstep(0.03, -0.03, np.abs(xx) - 0.26 * np.sqrt(np.clip(1 - (yy / 0.72) ** 2, 0, 1))) * (np.abs(yy) < 0.72))
    m, b = principled("Eye", None, 0.06)
    link_image(m, b, "Base Color", make_image("eye_color", np.clip(c, 0, 1)))
    for sx, s in ((1, "L"), (-1, "R")):
        V, Q = ball((0, 0, 0), (EYE_R,) * 3, nu=48, nv=32)
        V = V[:, [0, 2, 1]] * np.array([1, -1, 1], F)      # 극점을 앞(-Y)으로
        ob = make_object(f"Cat_Eye_{s}", V, Q, None, [m])
        uv = ob.data.uv_layers.new(name="UVMap")
        co = V[[l.vertex_index for l in ob.data.loops]]
        uv.data.foreach_set("uv", (co[:, [0, 2]] / EYE_R * 0.5 + 0.5).astype(F).ravel())
        M = Matrix(eye_basis(sx).tolist()).to_4x4()
        M.translation = Vector(map(float, EYE * np.array([sx, 1, 1], F)))
        bind(ob, rig, f"eye_{s}")
        ob.matrix_world = M


def build_props(rig, body):
    # 목걸이: 목둘레를 따라 두른 띠
    c, slope = COLLAR_C, COLLAR_SLOPE
    torso = lambda P: parts(P)["torso"]
    rad = []
    A = np.linspace(0, 2 * np.pi, 96, endpoint=False)
    D = unit(np.stack([np.sin(A), -np.cos(A), -np.cos(A) * slope], -1).astype(F))
    for d in D:
        t = np.linspace(0.2, 1.1, 180)
        v = torso((c + t[:, None] * d).astype(F))
        rad.append(t[np.argmax(v > 0)])
    rad = np.array(rad)
    for _ in range(6):
        rad = (np.roll(rad, 1) + rad + np.roll(rad, -1)) / 3
    up = unit(np.array([0, -slope, 1.0], F))
    prof = [(0.050, -0.066), (0.100, -0.056), (0.110, 0.0), (0.100, 0.056), (0.050, 0.066), (0.020, 0.0)]
    V = np.stack([c + (rad + o)[:, None] * D + up * z for o, z in prof], 1).reshape(-1, 3)
    k, n = len(prof), len(A)
    f = [(i * k + j, ((i + 1) % n) * k + j, ((i + 1) % n) * k + (j + 1) % k, i * k + (j + 1) % k) for i in range(n) for j in range(k)]
    collar, _ = principled("Collar", hexcol("#D8382F"), 0.5)
    ob = make_object("Cat_Collar", V, f, {"chest": np.full(len(V), 0.62), "neck": np.full(len(V), 0.38)}, [collar])
    bind(ob, rig)

    # 방울
    gold, _ = principled("Bell", hexcol("#F4BE45"), 0.22, Metallic=1.0)
    dark, _ = principled("BellHole", hexcol("#2A1808"), 0.8)
    front = c + (rad[0] + 0.115) * D[0]
    b0 = front + np.array([0, -0.060, -0.120], F)
    V1, Q1 = ball(b0, (0.112, 0.112, 0.106), nu=32, nv=20)
    a = np.linspace(0, 2 * np.pi, 40, endpoint=False)
    V2, Q2 = tube(np.stack([b0[0] + 0.113 * np.cos(a), b0[1] + 0.113 * np.sin(a), np.full(40, b0[2] - 0.004)], -1), 0.011, 6, True)
    V3, Q3 = tube([b0 + np.array([x, -0.1125 * math.cos(x / 0.075), -0.055], F) for x in np.linspace(-0.05, 0.05, 8)], 0.009, 6)
    V4, Q4 = ball(b0 + np.array([0, -0.080, -0.072], F), (0.020, 0.020, 0.020), nu=10, nv=8)
    a = np.linspace(0, 2 * np.pi, 20, endpoint=False)
    V5, Q5 = tube(np.stack([np.full(20, b0[0]), b0[1] + 0.028 * np.cos(a), b0[2] + 0.122 + 0.030 * np.sin(a)], -1), 0.010, 6, True)
    V, faces, mat, _ = merge([(V1, Q1, 0, {}), (V2, Q2, 0, {}), (V3, Q3, 1, {}), (V4, Q4, 1, {}), (V5, Q5, 0, {})])
    ob = make_object("Cat_Bell", V, faces, None, [gold, dark])
    ob.data.polygons.foreach_set("material_index", mat)
    bind(ob, rig, "bell")

    # 방석
    rows, nr, ns = [], 34, 96
    for i in range(nr):
        s = i / (nr - 1)
        for j in range(ns):
            a = 2 * math.pi * j / ns
            puffy = 0.5 + 0.5 * math.cos(a * 12)
            if s < 0.62:
                r = 1.72 * s / 0.62
                z = -0.02 + 0.13 * sstep(0.95, 1.5, r) - 0.03 * (1 - puffy) * sstep(1.2, 1.7, r)
            else:
                q = (s - 0.62) / 0.38 * math.pi
                r = 1.72 + (0.30 + 0.035 * puffy) * math.sin(q) - 0.10 * q / math.pi
                z = 0.11 - 0.30 * (1 - math.cos(q)) - 0.03 * (1 - puffy) * (1 - q / math.pi)
            rows.append((r * math.cos(a), r * math.sin(a) + 0.05, z))
    V = np.array(rows, F)
    cloth, _ = principled("Cushion", hexcol("#D98E22"), 0.95)
    pipe, _ = principled("Piping", hexcol("#F6E3BC"), 0.8)
    a = np.linspace(0, 2 * np.pi, ns, endpoint=False)
    rim = 2.0 + 0.035 * (0.5 + 0.5 * np.cos(a * 12))
    P2, Q2 = tube(np.stack([rim * np.cos(a), rim * np.sin(a) + 0.05, np.full(ns, -0.19)], -1), 0.030, 8, True)
    V, f, mat, _ = merge([(V, [q[::-1] for q in grid_faces(ns, nr, True)], 0, {}), (P2, Q2, 1, {})])
    ob = make_object("Cushion", V, f, None, [cloth, pipe])
    ob.data.polygons.foreach_set("material_index", mat)


# ------------------------------------------------------------------ 8. 블렌더에서 열었을 때의 모습
def stage(rig):
    """눈을 뜨고 꼬리를 감은 자세로 바꾸고 조명과 카메라를 놓는다. 웹용 glb를 내보낸 다음에 부른다."""
    sc, pb = bpy.context.scene, rig.pose.bones

    def turn(name, q):
        M = pb[name].bone.matrix_local
        pb[name].matrix = Matrix.Translation(M.translation) @ q.to_matrix().to_4x4() @ M.to_3x3().to_4x4()

    for sx, side in ((1, "L"), (-1, "R")):
        B = Matrix(eye_basis(sx).tolist())
        turn(f"lidU_{side}", Quaternion(B @ Vector((1, 0, 0)), -0.96))
        turn(f"lidD_{side}", Quaternion(B @ Vector((1, 0, 0)), 0.80))
        turn(f"eye_{side}", (B @ Vector((0, -1, 0))).rotation_difference(Vector((0, -1, 0))))

    # 꼬리: 몸을 감는 곡선을 마디 길이로 나눠 뼈를 하나씩 눕힌다
    c = np.array([(0, TAIL_Y0, TAIL_Z), (0.42, 1.18, 0.23), (0.95, 0.98, 0.20), (1.22, 0.35, 0.20), (1.20, -0.35, 0.20), (0.98, -0.86, 0.20), (0.55, -1.10, 0.20)])
    for _ in range(5):
        c = np.concatenate([c[:1], np.stack([c[:-1] * 0.75 + c[1:] * 0.25, c[:-1] * 0.25 + c[1:] * 0.75], 1).reshape(-1, 3), c[-1:]])
    run = np.concatenate([[0], np.cumsum(norm(np.diff(c, axis=0)))])
    at = np.arange(TAIL_N + 1) * TAIL_LEN / TAIL_N
    pts = [Vector([float(np.interp(a, run, c[:, k])) for k in range(3)]) for a in at]
    q, prev = Quaternion(), Vector((0, 1, 0))
    for i in range(TAIL_N):
        d = (pts[i + 1] - pts[i]).normalized()
        q, prev = prev.rotation_difference(d) @ q, d
        b = pb[f"tail_{i + 1:02d}"]
        b.matrix = Matrix.Translation(pts[i]) @ q.to_matrix().to_4x4() @ b.bone.matrix_local.to_3x3().to_4x4()
        bpy.context.view_layer.update()

    def add(name, data, loc, target):
        ob = bpy.data.objects.new(name, data)
        sc.collection.objects.link(ob)
        ob.location = loc
        ob.rotation_euler = (Vector(target) - Vector(loc)).to_track_quat("-Z", "Y").to_euler()
        return ob

    for name, power, size, color, loc in (("Key", 900, 2.5, "#FFE9C4", (4.6, -5.4, 6.6)), ("Rim", 700, 2.0, "#FFF3DC", (-4.6, 5.2, 4.6)), ("Fill", 160, 6.0, "#A9D3D6", (-6.0, -5.0, 3.0))):
        li = bpy.data.lights.new(name, "AREA")
        li.energy, li.size, li.color = power, size, [float(x) for x in hexcol(color) ** 2.2]
        add(name, li, loc, (0, 0, 1.4))
    cam = bpy.data.cameras.new("Camera")
    cam.lens = 72
    sc.camera = add("Camera", cam, (0, -12.0, 2.7), (0, 0, 1.45))
    floor, _ = principled("Floor", hexcol("#8FCABD"), 0.9)
    make_object("Floor", np.array([(-30, -30, -0.47), (30, -30, -0.47), (30, 30, -0.47), (-30, 30, -0.47)], F), [(0, 1, 2, 3)], None, [floor])
    sc.world = bpy.data.worlds.new("World")
    sc.world.use_nodes = True
    sc.world.node_tree.nodes["Background"].inputs[0].default_value = (0.30, 0.55, 0.50, 1)
    sc.world.node_tree.nodes["Background"].inputs[1].default_value = 0.7
    sc.render.resolution_x = sc.render.resolution_y = 1080
    rig.show_in_front = False
    for area in (a for s in bpy.data.screens for a in s.areas if a.type == "VIEW_3D"):
        area.spaces.active.shading.type = "MATERIAL"
        area.spaces.active.region_3d.view_perspective = "CAMERA"


def main():
    if not bpy.app.background:
        raise RuntimeError("블렌더 창 안에서 돌리면 열어 둔 작업이 사라집니다. 맨 위에 적힌 명령으로 실행하세요.")
    bpy.ops.wm.read_factory_settings(use_empty=True)
    rig = build_rig()
    mouth_path()
    body = build_fur(rig)
    build_face(rig)
    build_eyes(rig)
    build_props(rig, body)
    bpy.ops.object.select_all(action="SELECT")
    out = os.path.join(HERE, "cat.glb")
    bpy.ops.export_scene.gltf(filepath=out, export_format="GLB", use_selection=True, export_yup=True, export_attributes=True,
                              export_animations=False, export_rest_position_armature=True, export_image_format="WEBP",
                              export_image_quality=88, export_tangents=False)
    print(f"  cat.glb {os.path.getsize(out) / 1e6:.1f}MB")
    stage(rig)
    bpy.ops.wm.save_as_mainfile(filepath=os.path.join(HERE, "cat.blend"), compress=True)


if __name__ == "__main__":
    main()
