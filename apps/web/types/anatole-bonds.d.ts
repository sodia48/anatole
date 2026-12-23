declare module "*/public/anatole-bonds.mjs" {
  export function scenario(face: number, coupon: number, years: number, rate: number, shock: number): {
    labels: Map<string, [string, string]>;
    widths: Map<number, string>;
  };
}
