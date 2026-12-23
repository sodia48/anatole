import {test,expect} from "@playwright/test";

const chartURL="/focus/RY?view=chart";

test("Linked workstation restores four panes, synchronizes pointer and time",async({page})=>{
  const pageErrors:string[]=[];
  page.on("pageerror",error=>pageErrors.push(error.message));
  await page.goto(chartURL);
  const choice=page.getByRole("combobox",{name:/Disposition|Arrangement/});
  await choice.selectOption("four");
  const charts=page.locator(".fp-linked .fp-chartCanvas");
  await expect(charts).toHaveCount(4);
  if((page.viewportSize()?.width??0)>760){
    const first=charts.first();
    await expect(first).toBeVisible();
    await first.scrollIntoViewIfNeeded();
    const bounds=await first.boundingBox();
    await page.mouse.move(bounds!.x+bounds!.width*.44,bounds!.y+96);
    await expect(first).toHaveAttribute("data-cursor",/^\d+$/);
    const stamp=await first.getAttribute("data-cursor");
    for(const i of [1,2,3])await expect(charts.nth(i)).toHaveAttribute("data-cursor",stamp!);
    const previous=await first.getAttribute("data-range");
    await page.mouse.wheel(0,-340);
    await expect.poll(()=>first.getAttribute("data-range")).not.toBe(previous);
    await expect(first).toHaveAttribute("data-range",/^\d+\/\d+$/);
    await expect.poll(async()=>new Set(await charts.evaluateAll(nodes=>nodes.map(node=>node.getAttribute("data-range")))).size).toBe(1);
  }else{
    await expect(page.locator(".fp-linked .fp-chartPanel:visible")).toHaveCount(1);
    await page.locator(".fp-swap").last().click();
    await expect(charts.last()).toBeVisible();
    for(const i of [2,1,0]) await page.locator(".fp-swap").nth(i).click();
    const period=page.getByLabel(/Unité de temps|Timeframe/i);
    for(const frame of ["1W","1D"]){
      await period.selectOption(frame);
      await expect(page.locator(".fp-linked .fp-chartPanel h2")).toHaveText(Array(4).fill(new RegExp(frame)));
      await expect(charts.first()).toBeVisible();
    }
  }
  await page.getByRole("button",{name:/Sauvegarder le layout|Save layout/}).click();
  await page.reload();
  await expect(choice).toHaveValue("four");
  await expect(charts).toHaveCount(4);
  expect(pageErrors).toEqual([]);
});

test("Replay conceals future prices and removes future fills after a rewind",async({page})=>{
  await page.route("**/api/v1/analysis/native-history?*",r=>{
    const symbol=new URL(r.request().url()).searchParams.get("symbol");
    const points=[100,115,110,9987].map((close,i)=>({
      time:Date.UTC(2024,0,8+i)/1000,open:close-5,high:close,low:close-5,close,volume:30,
    }));
    return r.fulfill({json:{symbol,source:"Test historical tape",currency:"CAD",points,events:[]}});
  });
  await page.goto(chartURL);
  await page.getByRole("button",{name:/Relecture historique|Historical replay/}).click();
  const replay=page.locator(".fp-replay");
  await replay.getByRole("button",{name:/Démarrer|Start/}).click();
  await expect(replay).toContainText("2024-01-08");
  await expect(replay).not.toContainText(/2024-01-11|9.?987/);
  await expect(page.locator(".fp-workspace")).toHaveCount(0);
  await replay.getByRole("button",{name:/Acheter|Buy/}).click();
  await expect(replay).not.toContainText("× 110");
  await replay.getByRole("button",{name:/Avance|Next/}).click();
  await expect(replay).toContainText("× 110");
  await expect(replay).not.toContainText("2024-01-11");
  await replay.getByRole("button",{name:/Recul|Back/}).click();
  await expect(replay).not.toContainText("× 110");
  await replay.getByRole("button",{name:/Avance|Next/}).click();
  await expect(replay).not.toContainText("× 110");
  await replay.getByRole("button",{name:/Enregistrer le bilan|Save report/}).click();
  await expect(replay.getByRole("status")).toContainText(/sauvegardé|saved/);
  await replay.getByRole("button",{name:/Quitter|Exit/}).click();
  await expect(page.locator(".fp-workspace")).toBeVisible();
});
