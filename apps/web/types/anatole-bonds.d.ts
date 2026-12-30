declare module "*/public/anatole-bonds.mjs" {
  export function displayBp(a: number, b: number): number;
  export function scenario(face: number, coupon: number, years: number, rate: number, shock: number, full?: boolean): {
    labels: Map<string, [string, string]>;
    widths: Map<number, string>;
  };
}
