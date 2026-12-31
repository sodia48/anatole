// Next/Turbopack build-time only. Keep the client boundary and TSX source.
// React's classic factory avoids repeating JSX runtime wrappers and children
// keys for dense views. No app state, network requests or output-file edits.
import ts from "typescript";

// Reviewed modules only. Keep future views and modules outside this list on
// the Next default. File paths are relative to the web components folder.
const views = new Set([
  "account/AccountClient.tsx",
  "analysis/ComparatorClient.tsx",
  "analysis/ResearchCompare.tsx",
  "analysis/TerminalClient.tsx",
  "analysis/TerminalV2Sections.tsx",
  "canada/Canada360Client.tsx",
  "company-network/RelationshipEvidencePanel.tsx",
  "discovery/CalendarClient.tsx",
  "discovery/EarningsCalendarPanel.tsx",
  "discovery/NewsClient.tsx",
  "discovery/PsychologyClient.tsx",
  "discovery/ResearchTable.tsx",
  "focus-pro/FocusBacktestPanel.tsx",
  "focus-pro/FocusWorkspace.tsx",
  "institutional/InstitutionalHub.tsx",
  "institutions/InstitutionsClient.tsx",
  "institutions/Markets.tsx",
  "news/NewsIntelligenceReader.tsx",
  "notifications/NotificationsClient.tsx",
  "options/OptionsClient.tsx",
  "options/OptionsPortfolio.tsx",
  "options/OptionsScreener.tsx",
  "options/StrategyBuilder.tsx",
  "options/VolatilityIntelligence.tsx",
  "performance/PerformanceOperationsClient.tsx",
  "settings/PreferencesForm.tsx",
  "stock/FocusCapital.tsx",
  "stock/FocusDiagnostic.tsx",
  "stock/FocusPeers.tsx",
  "stock/FocusScenarios.tsx",
  "stock/FocusSeriesChart.tsx",
  "workspace/AdvisorCommandCenter.tsx",
  "workspace/AdvisorV4Layer.tsx",
  "workspace/AdvisorV8Layer.tsx",
  "workspace/AdvisorV9Layer.tsx",
  "workspace/AlertsClient.tsx",
  "workspace/AssistantClient.tsx",
  "workspace/DataQualityClient.tsx",
  "workspace/PortfolioClient.tsx",
  "workspace/PortfolioIntelligence.tsx",
  "workspace/PortfolioPerformancePanel.tsx",
  "workspace/ShoppingClient.tsx",
  "workspace/ShoppingMortgageRecommendations.tsx",
  "workspace/ShoppingProductRecommendations.tsx",
]);

function eligible(source) {
  // Never reinterpret existing pragmas, non-client modules or private helpers.
  if (!source.startsWith('"use client";') || /@jsx|__view(Node|Part|React)/.test(source)) return false;
  const file = ts.createSourceFile("view.tsx", source, ts.ScriptTarget.Latest, false, ts.ScriptKind.TSX);
  let count = 0;
  function unsafe(node) {
    // Keep the default runtime for spreads (key ordering), explicit special
    // internals and JSX namespaces. Check JSX, not ordinary object spreads.
    if (ts.isJsxSpreadAttribute(node) || ts.isJsxNamespacedName(node)) return true;
    if (ts.isJsxAttribute(node) && ["__self", "__source"].includes(node.name.text)) return true;
    if (ts.isJsxOpeningElement(node) || ts.isJsxSelfClosingElement(node)) count++;
    return ts.forEachChild(node, unsafe);
  }
  return !file.parseDiagnostics?.length && !unsafe(file) && count >= 25;
}

export default function compactClient(source) {
  const name = this.resourcePath.replaceAll("\\", "/").split("/apps/web/components/").at(-1);
  if (!views.has(name) || !eligible(source)) return source;
  // Keep source line positions and the directive prologue. SWC still parses,
  // optimizes, bundles and minifies these modules for both SSR and hydration.
  return source.replace(
    '"use client";',
    [
      "/** @jsxRuntime classic */",
      "/** @jsx __viewNode */",
      "/** @jsxFrag __viewPart */",
      '"use client";',
      'import * as __viewReact from "react";',
      "const __viewNode = __viewReact.createElement, __viewPart = __viewReact.Fragment;",
    ].join(" "),
  );
}
