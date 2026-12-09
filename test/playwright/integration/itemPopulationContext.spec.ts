import { test, expect, type Page } from '@playwright/test';
import { addFormToPage, byId, waitForLFormsReady } from '../support/lforms-helpers';

declare const LForms: {
  Util: {
    getFormFHIRData(resourceType: 'QuestionnaireResponse', version: 'R4', container: string): unknown;
  };
};

async function getResponse(page: Page) {
  return page.evaluate(() =>
    LForms.Util.getFormFHIRData('QuestionnaireResponse', 'R4', 'formContainer'));
}

test.describe('itemPopulationContext', () => {
  test.beforeEach(async ({ page }) => {
    await page.goto('/test/pages/addFormToPageTest.html');
    await waitForLFormsReady(page);
  });

  test('should populate child questions from a single-resource group context', async ({ page }) => {
    await addFormToPage(page, 'questionnaire-itemPopulationContext.json', 'formContainer', { fhirVersion: 'R4' });

    await expect(page.locator('#formContainer input[id^="given-name/"]')).toHaveCount(1);
    await expect(page.locator('#formContainer input[id^="family-name/"]')).toHaveCount(1);
    await expect(byId(page, 'given-name/1/1')).toHaveValue('Jane');
    await expect(byId(page, 'family-name/1/1')).toHaveValue('Doe');

    const response = await getResponse(page);
    expect(response).toMatchObject({
      resourceType: 'QuestionnaireResponse',
      item: [{
        linkId: 'patient',
        item: [
          { linkId: 'given-name', answer: [{ valueString: 'Jane' }] },
          { linkId: 'family-name', answer: [{ valueString: 'Doe' }] }
        ]
      }]
    });
    expect(response).not.toHaveProperty('item.0.answer');
  });

  test('should create one repeating group per resource with independent names', async ({ page }) => {
    await addFormToPage(page, 'questionnaire-itemPopulationContext-repeating.json', 'formContainer', { fhirVersion: 'R4' });

    await expect(page.locator('#formContainer input[id^="given-name/"]')).toHaveCount(2);
    await expect(page.locator('#formContainer input[id^="family-name/"]')).toHaveCount(2);
    await expect(byId(page, 'given-name/1/1')).toHaveValue('Jane');
    await expect(byId(page, 'family-name/1/1')).toHaveValue('Doe');
    await expect(byId(page, 'given-name/2/1')).toHaveValue('John');
    await expect(byId(page, 'family-name/2/1')).toHaveValue('Smith');

    const response = await getResponse(page);
    expect(response).toMatchObject({
      resourceType: 'QuestionnaireResponse',
      item: [
        {
          linkId: 'patient',
          item: [
            { linkId: 'given-name', answer: [{ valueString: 'Jane' }] },
            { linkId: 'family-name', answer: [{ valueString: 'Doe' }] }
          ]
        },
        {
          linkId: 'patient',
          item: [
            { linkId: 'given-name', answer: [{ valueString: 'John' }] },
            { linkId: 'family-name', answer: [{ valueString: 'Smith' }] }
          ]
        }
      ]
    });
    expect(response).not.toHaveProperty('item.0.answer');
    expect(response).not.toHaveProperty('item.1.answer');
  });

  test('should populate repeating question answers and retain their child contexts after an edit', async ({ page }) => {
    await addFormToPage(page, 'questionnaire-itemPopulationContext-repeating-items.json', 'formContainer', { fhirVersion: 'R4' });

    await expect(page.locator('#formContainer input[id^="given-name/"]')).toHaveCount(2);
    await expect(page.locator('#formContainer input[id^="family-name/"]')).toHaveCount(2);
    await expect(byId(page, 'given-name/1')).toHaveValue('Jane');
    await expect(byId(page, 'given-name/2')).toHaveValue('John');
    await expect(byId(page, 'family-name/1/1')).toHaveValue('Doe');
    await expect(byId(page, 'family-name/2/1')).toHaveValue('Smith');

    const expectedResponse = {
      resourceType: 'QuestionnaireResponse',
      item: [{
        linkId: 'given-name',
        answer: [
          {
            valueString: 'Jane',
            item: [{ linkId: 'family-name', answer: [{ valueString: 'Doe' }] }]
          },
          {
            valueString: 'John',
            item: [{ linkId: 'family-name', answer: [{ valueString: 'Smith' }] }]
          }
        ]
      }]
    };
    const response = await getResponse(page);
    expect(response).toMatchObject(expectedResponse);
    expect(response).not.toHaveProperty('item.0.item');

    await byId(page, 'given-name/1').fill('Alice');
    await byId(page, 'given-name/1').press('Tab');
    await expect(byId(page, 'given-name/1')).toHaveValue('Alice');
    await expect(byId(page, 'given-name/2')).toHaveValue('John');
    await expect(byId(page, 'family-name/1/1')).toHaveValue('Doe');
    await expect(byId(page, 'family-name/2/1')).toHaveValue('Smith');
    expectedResponse.item[0].answer[0].valueString = 'Alice';
    await expect.poll(() => getResponse(page)).toMatchObject(expectedResponse);
  });
});
