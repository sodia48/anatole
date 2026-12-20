import { Explore } from "@/components/EconomicLab";
import { IpoInsidersClient } from "../../components/ipo-insiders/IpoInsidersClient";

export default function IpoInsidersPage() {
  return <><Explore links={[]} markets="radar" /><IpoInsidersClient initialTab="ipo" /></>;
}
