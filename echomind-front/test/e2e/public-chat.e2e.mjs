import { expect, test } from "@playwright/test";

test("o chat público mostra o erro e responde na nova tentativa", async ({ page }, testInfo) => {
  await page.goto("/p/ds04-fixture");
  const question = page.getByRole("textbox", { name: "Digite sua pergunta" });
  const send = page.getByRole("button", { name: "Enviar pergunta" });
  const errorMessage = page.getByText("Não foi possível obter uma resposta agora. Tente novamente em instantes.");

  await expect(question).toBeEnabled();
  await question.fill("falha de teste");
  await send.click();
  await expect(errorMessage).toBeVisible();
  await expect(page.getByText("detalhe interno da fixture")).toHaveCount(0);
  await errorMessage.scrollIntoViewIfNeeded();
  await page.screenshot({ path: testInfo.outputPath("falha-tratada.png") });

  await question.fill("Como acessar a biblioteca?");
  await send.click();
  const answer = page.getByText("Resposta local preservada após a navegação e a troca de largura.");
  await expect(answer).toBeVisible({ timeout: 15_000 });
  await expect(question).toBeEnabled();
  await expect(errorMessage).toHaveCount(0);
  await answer.scrollIntoViewIfNeeded();
  await page.screenshot({ path: testInfo.outputPath("resposta-concluida.png") });
});

test("no celular o menu desce abaixo do tema e preserva a conversa ao ampliar a tela", async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 824 });
  await page.route("**/public/ds04-fixture/geo-campus", (route) => route.fulfill({
    json: {
      campuses: [{ id: "campus", name: "Campus de teste", active: true, center_lat: -23, center_lng: -46, zoom: 17 }],
      buildings: [], spaces: [], landmarks: [],
    },
  }));
  await page.goto("/p/ds04-fixture");
  const nav = page.locator("#portal-navigation");
  const toggle = page.getByRole("button", { name: "Abrir menu" });
  const theme = page.getByRole("switch", { name: "Tema claro" });
  const input = page.getByRole("textbox", { name: "Digite sua pergunta" });
  await input.fill("Meu rascunho");
  await expect(nav).toBeHidden();
  await expect(theme.locator(".lucide-moon")).toBeVisible();
  await theme.click();
  await expect(theme).toBeChecked();
  await expect(theme.locator(".lucide-sun")).toBeVisible();

  const active = nav.locator('[aria-current="page"]');
  const openMenu = async (tab) => {
    await toggle.click();
    await expect(active).toHaveAccessibleName(tab);
    await expect(nav.getByText("Onde estou?")).toBeInViewport({ ratio: 1 });
    const menu = await nav.boundingBox();
    const themeBox = await theme.boundingBox();
    expect(menu.y).toBeGreaterThanOrEqual(themeBox.y + themeBox.height);
    expect(menu.y).toBeLessThan(100);
    const caption = active.locator("strong").locator("..");
    await expect(caption).not.toHaveCSS("background-color", "rgba(0, 0, 0, 0)");
    const icon = await active.locator("svg").boundingBox();
    expect((await caption.boundingBox()).x).toBeGreaterThan(icon.x + icon.width);
  };
  await openMenu("Chat");
  await expect(page.getByRole("link", { name: /Privacidade/ })).toBeHidden();
  await expect(nav.getByText("Nova conversa?")).toBeVisible();
  await expect(nav.getByText("Onde estou?")).toBeVisible();
  await theme.click();
  await expect(theme).not.toBeChecked();
  await expect(nav).toBeVisible();
  await theme.click();
  await nav.getByText("Eventos do dia").click();
  await expect(page).toHaveURL(/tab=eventos/);
  await expect(nav).toBeHidden();
  await openMenu("Eventos");
  const agenda = page.getByRole("main");
  await expect(page.getByText("Evento de teste 1")).toBeVisible();
  await agenda.dispatchEvent("pointerdown", { pointerType: "touch" });
  await agenda.evaluate((element) => element.scrollBy(0, 180));
  await expect.poll(() => agenda.evaluate((element) => element.scrollTop)).toBeGreaterThan(0);
  await expect(nav).toBeVisible();
  await nav.getByText("Onde estou?").click();
  await expect(page).toHaveURL(/tab=locais/);
  await expect(nav).toBeHidden();
  await openMenu("Locais");
  await nav.getByText("Nova conversa?").click();
  await expect(input).toHaveValue("Meu rascunho");
  await expect(theme).toBeChecked();

  await page.setViewportSize({ width: 768, height: 824 });
  await expect(theme).toBeHidden();
  await expect(nav).toBeVisible();
  await expect(input).toHaveValue("Meu rascunho");
});
