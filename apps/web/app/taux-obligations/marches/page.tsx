import { EconomicLab } from "@/components/EconomicLab";
import "@/components/fixed-income/lab.css";
import "@/components/fixed-income/fi-curves.css";
import "@/components/fixed-income/fi-registry.css";
export default function Markets({searchParams}:{searchParams:Promise<{view?:string}>}) {
  return <EconomicLab searchParams={searchParams} bond/>;
}
