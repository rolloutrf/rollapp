import assert from "node:assert/strict";

async function settleCalendar(calendar) {
  await calendar.evaluate(async (element) => {
    const layer = element.closest('[data-slot="popover-content"]') || element;
    await Promise.allSettled(layer.getAnimations({ subtree: true }).map((animation) => animation.finished));
  });
}

export async function selectCalendarOption(page, trigger, name) {
  await trigger.click();
  const popup = page.locator('[data-slot="select-content"]:visible');
  await popup.waitFor();
  await popup.evaluate(async (element) => {
    await Promise.allSettled(element.getAnimations({ subtree: true }).map((animation) => animation.finished));
  });
  const option = popup.getByRole('option', { name, exact: true });
  await option.scrollIntoViewIfNeeded();
  const spacing = await option.evaluate(row => {
    const popup = row.closest('[data-slot="select-content"]');
    const group = row.closest('[data-slot="select-group"]');
    const menu = getComputedStyle(popup);
    const item = getComputedStyle(row);
    return [menu.paddingInlineStart, getComputedStyle(group).paddingInlineStart, item.paddingInlineStart, item.paddingInlineEnd];
  });
  assert.deepEqual(spacing, ['4px', '0px', '12px', '40px'], 'Grouped calendar options must use the common inset once');
  await option.click();
  await popup.waitFor({ state: 'hidden' });
}

async function fieldAppearance(element) {
  const css = getComputedStyle(element);
  // Resolve the current theme before sampling any interpolated field colors.
  void css.borderTopColor;
  await Promise.allSettled(element.getAnimations().map(animation => animation.finished));
  return [
    element.offsetHeight, css.fontSize, css.fontWeight, css.lineHeight, css.borderTopLeftRadius,
    css.borderTopRightRadius, css.borderBottomRightRadius, css.borderBottomLeftRadius,
    css.borderTopColor, css.borderTopWidth, css.backgroundColor, css.paddingInlineStart, css.paddingInlineEnd,
  ];
}

async function settleFieldColors(field) {
  await field.evaluate(async (element) => {
    getComputedStyle(element).borderTopColor;
    await Promise.allSettled(element.getAnimations().map((animation) => animation.finished));
  });
}

// Real unsaved forms. Read effects are rejected without replacement; every
// mutation fails the check. Selection only changes the owning React draft.
export async function runDateFieldConsistencyChecks(browser, origin, widths) {
  const cases = [
    ['course',['Дата начала','Дата завершения']],
    ['conference',['Дата начала','Дата завершения']],
    ['coaching',['Дата']],
    ['medication',['Начало курса','Окончание курса']],
    ['workout',['Дата']],
    ['birthday',['День рождения']],
    ['event',['Дата события']],
  ];
  for(const width of widths) for(const [form,labels] of cases) {
    const page=await browser.newPage({viewport:{width,height:[390,1440].includes(width)?400:844}});
    page.setDefaultTimeout(10000);
    page.setDefaultNavigationTimeout(90000);
    const errors=[];
    page.on('pageerror',error=>errors.push(error.message));
    await page.route('**/api/**',route=>{if(route.request().method()!=='GET')errors.push('Unexpected API mutation');return route.abort();});
    await page.goto(`${origin}/__date-page?form=${form}`);
    if (form === 'birthday') {
      await page.getByRole('button', { name: 'Персональная информация', exact: true }).click();
    }
    const trigger=label=>page.getByRole('button',{name:new RegExp(`^${label}: `)});
    await trigger(labels[0]).waitFor();
    assert.equal(await page.locator('input[type="date"]').count(),0,`${form}: native date input remains`);
    const draft=page.getByRole('textbox').first();
    const input = page.locator('input[data-slot="input"]:not(.sr-only, [type="file"]):visible').first();
    await input.waitFor();
    await input.evaluate(async (element) => {
      const dialog = element.closest('[role="dialog"]');
      await Promise.allSettled(dialog?.getAnimations().map(animation => animation.finished) ?? []);
      element.blur();
      // Flush the focus change before waiting for its border transition.
      getComputedStyle(element).borderTopColor;
      await Promise.allSettled(element.getAnimations().map(animation => animation.finished));
    });
    const expectedAppearance = await input.evaluate(fieldAppearance);
    for (const label of labels) {
      const field = trigger(label);
      assert.equal(await field.getAttribute("data-date-field"), "");
      assert.deepEqual(await field.evaluate(fieldAppearance), expectedAppearance, `${form} ${width}: date field appearance`);
      assert(await field.evaluate(element => {
        const parent = element.closest('[data-slot="field"]').getBoundingClientRect();
        const button = element.getBoundingClientRect();
        return Math.abs(button.left - parent.left) <= 1 && Math.abs(button.right - parent.right) <= 1;
      }), `${form} ${width}: date field does not fill its column`);
    }
    if (form === "birthday") {
      const date = trigger(labels[0]);
      assert(await date.evaluate(element => {
        const box = element.getBoundingClientRect();
        const form = element.form;
        const fields = form.querySelectorAll('#settings-profile-name, [data-slot="input-group"], #settings-profile-bio');
        return fields.length === 3 && [...fields].every(field => {
          const other = field.getBoundingClientRect();
          return Math.abs(box.left - other.left) <= 1 && Math.abs(box.right - other.right) <= 1;
        });
      }), `${width}: birthday does not share the profile field rail`);
      if ([390, 1440].includes(width)) {
        await date.scrollIntoViewIfNeeded();
        await page.screenshot({ path: `/tmp/rollapp-date-field-birthday-${width}.png`, animations: "disabled" });
        await page.evaluate(() => document.documentElement.classList.remove("dark"));
        await Promise.all([settleFieldColors(date), settleFieldColors(input)]);
        assert.deepEqual(await date.evaluate(fieldAppearance), await input.evaluate(fieldAppearance), `${width}: light theme field appearance`);
        await page.screenshot({ path: `/tmp/rollapp-date-field-birthday-light-${width}.png`, animations: "disabled" });
        await page.evaluate(() => document.documentElement.classList.add("dark"));
      }
    }
    await draft.fill('Черновик даты');
    const sourceUrl=page.url();
    await trigger(labels[0]).click();
    const calendar=page.locator('[data-slot="calendar"]:visible');
    await calendar.waitFor();
    await settleCalendar(calendar);
    if(width<768) { await page.waitForURL(url=>url.searchParams.get('formScreen')!==new URL(sourceUrl).searchParams.get('formScreen'));await page.goBack(); }
    else await page.keyboard.press('Escape');
    await calendar.waitFor({state:'hidden'});
    assert.equal(await draft.inputValue(),'Черновик даты',`${form}: cancel discarded parent draft`);
    for(const [index,label] of labels.entries()) {
      await trigger(label).click(); await calendar.waitFor();
      await selectCalendarOption(page, calendar.getByRole('combobox', { name: 'Год', exact: true }), '2026');
      await selectCalendarOption(page, calendar.getByRole('combobox', { name: 'Месяц', exact: true }), 'окт.');
      if(index===1) assert(await calendar.locator('button[data-day="16.10.2026"]').isDisabled(),`${form}: end date permits a day before the start`);
      await calendar.locator(`button[data-day="${index===0?'17':'18'}.10.2026"]`).click();
      await calendar.waitFor({state:'hidden'});
      await trigger(label).filter({hasText:`${index===0?'17':'18'}.10.2026`}).waitFor();
      assert.equal(page.url(),sourceUrl,`${form}: selection left a nested history entry`);
      assert.equal(await draft.inputValue(),'Черновик даты',`${form}: selection discarded parent draft`);
    }
    // Every optional date can be cleared through the same picker. Required
    // workout dates deliberately have no clear action.
    await trigger(labels[0]).click();await calendar.waitFor();
    const clear=page.getByRole('button',{name:'Очистить дату',exact:true});
    if(form==='workout') { assert.equal(await clear.count(),0);if(width<768)await page.goBack();else await page.keyboard.press('Escape'); }
    else { await clear.click();await trigger(labels[0]).filter({hasText:'Выберите дату'}).waitFor(); }
    assert.equal(await draft.inputValue(),'Черновик даты');
    assert(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1),`${form}: root overflow`);
    assert.deepEqual(errors,[],`${form}: browser errors`);
    console.log(`PASS date-field ${width} ${form}: shared picker, cancel/select/clear, parent draft, range and no writes`);
    await page.close();
  }
  for(const width of widths) {
    const page=await browser.newPage({viewport:{width,height:400}});
    const errors=[];
    page.on('pageerror',error=>errors.push(error.message));
    await page.route('**/api/**',route=>{errors.push('Unexpected API request');return route.abort();});
    const base=`${origin}/__date-page?date=2026-10-17&bounded`;
    await page.goto(base);
    const trigger=page.getByRole('button',{name:'Выбрать дату: 17.10.2026',exact:true});
    await trigger.focus();await page.keyboard.press('Enter');
    const calendar=page.locator('[data-slot="calendar"]:visible');await calendar.waitFor();
    for(const day of ['15','21'])assert(await calendar.locator(`button[data-day="${day}.10.2026"]`).isDisabled(),'Dates outside min/max must be disabled');
    for(const day of ['16','20'])assert(await calendar.locator(`button[data-day="${day}.10.2026"]`).isEnabled(),'Inclusive range endpoints must remain selectable');
    await calendar.locator('button[data-day="18.10.2026"]').click();
    await page.getByRole('button',{name:'Выбрать дату: 18.10.2026',exact:true}).waitFor();
    await page.goto(base+'&disabled');
    assert(await trigger.isDisabled(),'Disabled fields must not open a picker');
    assert.equal(await page.locator('[data-slot="calendar"]:visible').count(),0);
    assert.deepEqual(errors,[]);
    console.log(`PASS date-bounds ${width}: keyboard, inclusive min/max, disabled and no writes`);
    await page.close();
  }
}
