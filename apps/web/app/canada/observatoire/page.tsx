import { EconomicLab } from "@/components/EconomicLab";
export default function Observatory(props:{searchParams:Promise<{view?:string}>}) {
  return <EconomicLab {...props} />;
}
