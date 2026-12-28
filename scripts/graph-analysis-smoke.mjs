import assert from "node:assert/strict";
export async function checkAnalysis(page, origin) {
  const entities = [
    {
      key: "task:t",
      kind: "task",
      title: "Изучить договор",
      progress: 0,
      updatedAt: "2025-01-01",
      deadline: "2099-08-12",
    },
    { key: "plan:a", kind: "project", title: "Подготовка" },
    { key: "plan:b", kind: "goal", title: "Переезд", score: 90 },
    { key: "plan:c", kind: "goal", title: "Свобода", score: 70 },
    { key: "wallet:main", kind: "wallet", title: "Кошелёк" },
  ];
  const edges = [
    ["task:t", "plan:a", "part"],
    ["plan:a", "plan:b", "helps"],
    ["plan:c", "task:t", "depends"],
    ["plan:a", "wallet:main", "requires"],
  ].map(([source, target, relation]) => ({ source, target, relation }));
  await page.route("**/api/planning/entity-links**", (route) => route.fulfill({ json: { entities, edges } }));
  const button = (name) => page.getByRole("button", { name, exact: true });
  for (const [width, height] of [
    [320, 568],
    [844, 390],
    [1440, 900],
  ])
    for (const dark of [false, true]) {
      await page.setViewportSize({ width, height });
      await page.goto(origin + "/app/wishes?tab=products&analysis=" + width + dark);
      await page.evaluate((d) => document.documentElement.classList.toggle("dark", d), dark);
      await button("Открыть граф желаний").click();
      let drill = true;
      for (const name of [
        "Поиск пути",
        "Стратегия",
        "Стратегия",
        "Дерево",
        "Ресурсы",
        "Тепловая карта",
        "Будущее",
      ]) {
        await button("Режим графа").press("Enter");
        await page.getByRole("combobox", { name: "Вид графа" }).click();
        await page.getByRole("option", { name, exact: true }).click();
        if (name === "Поиск пути") {
          for (const [label, title] of [
            ["Откуда", "Изучить договор"],
            ["Куда", "Переезд"],
          ]) {
            await page.getByRole("searchbox", { name: label }).fill(title);
            await page.getByRole("button", { name: new RegExp(title) }).click();
          }
          await button("Кратчайший путь · 2").waitFor();
        }
        if (name === "Стратегия" && drill) {
          drill = false;
          await page.getByRole("button", { name: /Изучить договор · 2/ }).click();
          await page.getByText("Влияет на · 3", { exact: true }).waitFor();
        }
        await button("Показать на графе").click();
        await button("Вернуться к исходному графу").waitFor();
        assert.equal(await page.getByText(/Нет объектов для режима/).count(), 0);
        assert(await page.locator(".fb-graph__header").evaluate((el) => el.scrollWidth <= el.clientWidth));
        await button("Вернуться к исходному графу").click();
      }
      console.log("Graph modes OK", width, dark);
    }
}
