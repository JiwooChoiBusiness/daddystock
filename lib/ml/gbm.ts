// LightGBM 이진 분류 모델 평가 (ml/train_final.py가 내보낸 평평한 나무 배열)
export interface FlatTree {
  f: number[]; // 분기 피처 인덱스
  t: number[]; // 임계값 (x <= t 이면 왼쪽)
  d: number[]; // 결측 시 왼쪽(1)/오른쪽(0)
  m: number[]; // 결측 처리: 0 None(NaN→0), 1 Zero, 2 NaN
  l: number[]; // 왼쪽 자식 (>=0 내부노드, <0 이면 ~리프)
  r: number[];
  v: number[]; // 리프 값
}

const ZERO = 1e-35;

function leafOf(tree: FlatTree, x: (number | null)[]): number {
  if (tree.f.length === 0) return tree.v[0];
  let node = 0;
  for (;;) {
    let val = x[tree.f[node]];
    const miss = tree.m[node];
    let goLeft: boolean;
    if (val == null || Number.isNaN(val)) {
      if (miss === 2) goLeft = tree.d[node] === 1;
      else {
        val = 0;
        goLeft = miss === 1 ? tree.d[node] === 1 : val <= tree.t[node];
      }
    } else if (miss === 1 && Math.abs(val) <= ZERO) {
      goLeft = tree.d[node] === 1;
    } else {
      goLeft = val <= tree.t[node];
    }
    const next = goLeft ? tree.l[node] : tree.r[node];
    if (next < 0) return tree.v[~next];
    node = next;
  }
}

/** 원점수(로짓) 합 */
export function rawScore(trees: FlatTree[], x: (number | null)[]): number {
  let s = 0;
  for (const t of trees) s += leafOf(t, x);
  return s;
}

export const sigmoid = (z: number) => 1 / (1 + Math.exp(-z));
