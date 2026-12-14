import {expect, test} from "@playwright/test";
import {byId, loadFromTestData, waitForLFormsReady} from "../../support/lforms-helpers";

test.describe('rendering-xhtml', () => {

  test.beforeEach(async ({ page }) => {
    await page.goto('/test/pages/lforms_testpage.html');
    await waitForLFormsReady(page);
  });

  test.describe('on contained valueset', () => {
    test('should display html if allowed in template options', async ({page}) => {
      await page.click('#allowHTML');
      await loadFromTestData(page, 'q-with-rendering-xhtml-contained-valueset.json', 'R5');
      // radio
      await expect(byId(page, 'item-group2-item1/1/1').locator('.testItalic')).toHaveCount(3);
      // checkbox
      await expect(byId(page, 'item-group2-item2/1/1').locator('.testItalic')).toHaveCount(3);
      // autocomplete
      await byId(page, 'group1-item1/1/1').focus();
      const listOptions = page.locator('#completionOptions li');
      await expect(listOptions.first()).toBeVisible();
      await expect(listOptions).toHaveCount(3);
      expect(await listOptions.nth(0).innerHTML()).toBe('<span class="listNum">1:</span>&nbsp; italic <i class="testItalic">A</i>');
      expect(await listOptions.nth(1).innerHTML()).toBe('<span class="listNum">2:</span>&nbsp; italic <i class="testItalic">B</i>');
      expect(await listOptions.nth(2).innerHTML()).toBe('<span class="listNum">3:</span>&nbsp; italic <i class="testItalic">C</i>');
      // Check the value in the field after the user selects something.
      await listOptions.nth(1).click();
      await expect(byId(page, 'group1-item1/1/1')).toHaveValue('italic B');
    });
  });
});
