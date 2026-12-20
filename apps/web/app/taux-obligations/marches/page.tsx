import { EconomicLab } from "@/components/EconomicLab";
export default function Markets({searchParams}:{searchParams:Promise<{view?:string}>}) {
  return <EconomicLab searchParams={searchParams} bond/>;
}
