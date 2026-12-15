// LightGBM 트리 평가 (ml/train_final.py의 flatten_tree가 내보낸 배열)
export interface FlatTree {
  f: number[]; // 분기 피처 인덱스
  t: number[]; // 임계값 (x <= t 이면 왼쪽)
  d: number[]; // 결측 시 왼쪽(1)/오른쪽(0)
  m: number[]; // 결측 처리: 0 None(NaN→0), 1 Zero, 2 NaN
  l: number[]; // 왼쪽 자식 (>=0 내부노드, <0 이면 ~리프)
  r: number[];
  v: number[]; // 리프 값
  iv?: number[]; // 내부 노드 평균 출력 (학습 표본 기준) — 피처별 기여 계산용
}

const ZERO = 1e-35;

/** 이 노드에서 왼쪽으로 가는가 (LightGBM 결측·0 처리 규칙) */
function goLeft(tree: FlatTree, node: number, x: (number | null)[]): boolean {
  let val = x[tree.f[node]];
  const miss = tree.m[node];
  if (val == null || Number.isNaN(val)) {
    if (miss === 2) return tree.d[node] === 1;
    val = 0;
    return miss === 1 ? tree.d[node] === 1 : val <= tree.t[node];
  }
  if (miss === 1 && Math.abs(val) <= ZERO) return tree.d[node] === 1;
  return val <= tree.t[node];
}

function leafOf(tree: FlatTree, x: (number | null)[]): number {
  if (tree.f.length === 0) return tree.v[0];
  let node = 0;
  for (;;) {
    const next = goLeft(tree, node, x) ? tree.l[node] : tree.r[node];
    if (next < 0) return tree.v[~next];
    node = next;
  }
}

/**
 * 피처별 기여 (Saabas 방식): 나무를 내려가며 갈림길마다 '도착한 쪽 평균 − 지금 평균'을 그 갈림길 피처에 더한다.
 * 합 + 시작값(뿌리 평균의 합) = 원점수. 양수면 점수를 올린 피처, 음수면 내린 피처.
 */
export function contributions(trees: FlatTree[], x: (number | null)[], nFeatures: number): { base: number; c: number[] } {
  const c = new Array<number>(nFeatures).fill(0);
  let base = 0;
  for (const t of trees) {
    if (t.f.length === 0 || !t.iv) {
      base += t.f.length === 0 ? t.v[0] : 0;
      continue;
    }
    let node = 0;
    let cur = t.iv[0];
    base += cur;
    for (;;) {
      const next = goLeft(t, node, x) ? t.l[node] : t.r[node];
      const val = next < 0 ? t.v[~next] : t.iv[next];
      c[t.f[node]] += val - cur;
      if (next < 0) break;
      cur = val;
      node = next;
    }
  }
  return { base, c };
}

/** 원점수(로짓) 합 */
export function rawScore(trees: FlatTree[], x: (number | null)[]): number {
  let s = 0;
  for (const t of trees) s += leafOf(t, x);
  return s;
}

export const sigmoid = (z: number) => 1 / (1 + Math.exp(-z));
