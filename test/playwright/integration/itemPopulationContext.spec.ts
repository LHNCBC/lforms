import { test, expect, type Page } from '@playwright/test';
import { addFormToPage, answerId, byId, waitForLFormsReady } from '../support/lforms-helpers';
import populationQuestionnaire from '../../data/R4/questionnaire-itemPopulationContext-repeating.json';

declare const LForms: {
  Util: {
    getFormFHIRData(resourceType: 'QuestionnaireResponse', version: 'R4', container: string): unknown;
    addFormToPage(form: unknown, container: string, options?: { fhirVersion: 'R4' }): Promise<void>;
    convertFHIRQuestionnaireToLForms(questionnaire: unknown, version: 'R4'): unknown;
    mergeFHIRDataIntoLForms(response: unknown, form: unknown, version: 'R4'): unknown;
  };
};

async function getResponse(page: Page) {
  return page.evaluate(() =>
    LForms.Util.getFormFHIRData('QuestionnaireResponse', 'R4', 'formContainer'));
}

async function loadPopulationForm(page: Page, items: unknown[], response?: unknown) {
  const questionnaire = { ...populationQuestionnaire, item: items };
  await page.evaluate(async ({ questionnaire, response }) => {
    if (response) {
      const definition = LForms.Util.convertFHIRQuestionnaireToLForms(questionnaire, 'R4');
      const merged = LForms.Util.mergeFHIRDataIntoLForms(response, definition, 'R4');
      await LForms.Util.addFormToPage(merged, 'formContainer');
    }
    else {
      await LForms.Util.addFormToPage(questionnaire, 'formContainer', { fhirVersion: 'R4' });
    }
  }, { questionnaire, response });
  await expect(page.locator('#formContainer .lhc-form-title')).toBeVisible();
}

test.describe('itemPopulationContext', () => {
  test.beforeEach(async ({ page }) => {
    await page.goto('/test/pages/addFormToPageTest.html');
    await waitForLFormsReady(page);
  });

  for (const {parentId, childId, isQuestion} of [
    {parentId: 'visit', childId: 'given-name', isQuestion: false},
    {parentId: 'visit3', childId: 'given-name3', isQuestion: true}
  ]) {
    test(`should initialize child population contexts in manually added ${isQuestion ? 'question' : 'group'} repetitions`, async ({ page }) => {
      await addFormToPage(page, 'questionnaire-itemPopulationContext-manual-repeat.json',
        'formContainer', { fhirVersion: 'R4' });

      await expect(byId(page, `${childId}/1/1/1`)).toHaveValue('Jane');
      if (isQuestion)
        await byId(page, `${parentId}/1`).fill('First visit');
      await byId(page, `${childId}/1/1/1`).fill('Edited');
      await byId(page, `${childId}/1/1/1`).press('Tab');
      await byId(page, 'given-name2/1/1').fill('Unrelated edit');
      await byId(page, 'given-name2/1/1').press('Tab');

      await byId(page, `add-${parentId}/1`).click();
      await expect(byId(page, `${childId}/2/1/1`)).toHaveValue('Jane');
      await expect(byId(page, `${childId}/1/1/1`)).toHaveValue('Edited');
      await expect(byId(page, 'given-name2/1/1')).toHaveValue('Unrelated edit');

      await byId(page, `${childId}/2/1/1`).fill('New edit');
      await byId(page, `${childId}/2/1/1`).press('Tab');
      await expect(byId(page, `${childId}/2/1/1`)).toHaveValue('New edit');
      await expect(page.locator(`#formContainer input[id^="${childId}/"]`)).toHaveCount(2);
    });
  }

  test('should populate two sub groups with contexts with initialExpressions set in a manually added group', async ({ page }) => {
    await addFormToPage(page, 'questionnaire-itemPopulationContext-child-context-multiple-values.json',
      'formContainer', { fhirVersion: 'R4' });

    await expect(byId(page, 'given-name/1/1/1')).toHaveValue('Jane');
    await expect(byId(page, 'given-name/1/2/1')).toHaveValue('John');
    await byId(page, 'add-visit/1').click();

    await expect(page.locator('#formContainer input[id^="given-name/2/"]')).toHaveCount(2);
    await expect(byId(page, 'given-name/2/1/1')).toHaveValue('Jane');
    await expect(byId(page, 'given-name/2/2/1')).toHaveValue('John');
    await expect(byId(page, 'given-name/1/1/1')).toHaveValue('Jane');
    await expect(byId(page, 'given-name/1/2/1')).toHaveValue('John');
  });

  test('should retain prefetched ValueSet options and populated answers on repeating choice questions', async ({ page }) => {
    const system = 'http://example.org/population-options';
    const coding = { system, code: 'yes', display: 'Yes' };
    await page.route('https://example.org/population-terminology/ValueSet/$expand?**', route =>
      route.fulfill({
        json: {
          resourceType: 'ValueSet',
          status: 'active',
          expansion: {
            identifier: 'population-options', timestamp: '2026-12-10T00:00:00Z',
            contains: [coding, { system, code: 'no', display: 'No' }]
          }
        }
      }));
    await loadPopulationForm(page, [{
      linkId: 'choice', text: 'Choice', type: 'choice', repeats: true,
      code: [coding],
      answerValueSet: 'http://example.org/population-options',
      extension: [
        ...populationQuestionnaire.item[0].extension,
        {
          url: 'http://hl7.org/fhir/StructureDefinition/preferredTerminologyServer',
          valueUrl: 'https://example.org/population-terminology'
        },
        {
          url: 'http://hl7.org/fhir/uv/sdc/StructureDefinition/sdc-questionnaire-initialExpression',
          valueExpression: { language: 'text/fhirpath', expression: '%qitem.code.first()' }
        }
      ]
    }]);

    await expect(page.locator('#formContainer input[id^="choice/"]')).toHaveCount(2);
    for (const repetition of [1, 2]) {
      await expect(byId(page, `choice/${repetition}`)).toHaveValue('Yes');
      await byId(page, `choice/${repetition}`).click();
      const options = page.locator('#lhc-tools-searchResults li');
      await expect(options).toHaveCount(2);
      await expect(options).toContainText(['Yes', 'No']);
      await byId(page, `choice/${repetition}`).press('Escape');
    }
    await expect.poll(() => getResponse(page)).toMatchObject({
      item: [{ linkId: 'choice', answer: [{ valueCoding: coding }, { valueCoding: coding }] }]
    });

    await byId(page, 'add-choice/2').click();
    await expect(page.locator('#formContainer input[id^="choice/"]')).toHaveCount(3);
    await byId(page, 'choice/3').click();
    await expect(page.locator('#lhc-tools-searchResults li')).toHaveCount(2);
    await expect(page.locator('#lhc-tools-searchResults li')).toContainText(['Yes', 'No']);
  });

  test('should initialize nested defaults in every automatically populated group', async ({ page }) => {
    const group = populationQuestionnaire.item[0];
    await loadPopulationForm(page, [{
      ...group,
      item: [...group.item, {
        linkId: 'defaults', type: 'group', item: [
          { linkId: 'consent', type: 'boolean', initial: [{ valueBoolean: true }] },
          { linkId: 'declined', type: 'boolean', initial: [{ valueBoolean: false }] },
          { linkId: 'count', type: 'integer', initial: [{ valueInteger: 0 }] },
          { linkId: 'date', type: 'date', initial: [{ valueDate: '2026-12-09' }] },
          {
            linkId: 'choice', type: 'choice',
            answerOption: [{
              valueCoding: { code: 'yes', display: 'Yes' }, initialSelected: true
            }]
          }
        ]
      }]
    }]);

    await expect(page.locator('#formContainer input[id^="given-name/"]')).toHaveCount(2);
    await expect(byId(page, 'given-name/1/1')).toHaveValue('Jane');
    await expect(byId(page, 'given-name/2/1')).toHaveValue('John');
    for (const repetition of [1, 2]) {
      await expect(byId(page, `count/${repetition}/1/1`)).toHaveValue('0');
      await expect(byId(page, `choice/${repetition}/1/1`)).toHaveValue('Yes');
    }
    const defaults = {
      linkId: 'defaults',
      item: [
        { linkId: 'consent', answer: [{ valueBoolean: true }] },
        { linkId: 'declined', answer: [{ valueBoolean: false }] },
        { linkId: 'count', answer: [{ valueInteger: 0 }] },
        { linkId: 'date', answer: [{ valueDate: '2026-12-09' }] },
        { linkId: 'choice', answer: [{ valueCoding: { code: 'yes', display: 'Yes' } }] }
      ]
    };
    await expect.poll(() => getResponse(page)).toMatchObject({
      item: [
        { linkId: 'patient', item: [{ linkId: 'given-name' }, { linkId: 'family-name' }, defaults] },
        { linkId: 'patient', item: [{ linkId: 'given-name' }, { linkId: 'family-name' }, defaults] }
      ]
    });
  });

  test('should restore all repeating child initial answers in every populated group', async ({ page }) => {
    const group = populationQuestionnaire.item[0];
    const system = 'http://example.org/child-options';
    const coding = { system, code: 'yes', display: 'Yes' };
    await page.route('https://example.org/child-terminology/ValueSet/$expand?**', route =>
      route.fulfill({
        json: {
          resourceType: 'ValueSet',
          status: 'active',
          expansion: {
            identifier: 'child-options', timestamp: '2026-12-10T00:00:00Z',
            contains: [coding, { system, code: 'no', display: 'No' }]
          }
        }
      }));
    await loadPopulationForm(page, [{
      ...group,
      item: [...group.item,
        {
          linkId: 'defaults', type: 'string', repeats: true,
          initial: [{ valueString: 'First' }, { valueString: 'Second' }],
          item: [{
            linkId: 'choice', text: 'Choice', type: 'choice',
            code: [coding],
            answerValueSet: 'http://example.org/child-options',
            extension: [
              {
                url: 'http://hl7.org/fhir/StructureDefinition/preferredTerminologyServer',
                valueUrl: 'https://example.org/child-terminology'
              },
              {
                url: 'http://hl7.org/fhir/uv/sdc/StructureDefinition/sdc-questionnaire-initialExpression',
                valueExpression: { language: 'text/fhirpath', expression: '%qitem.code.first()' }
              }
            ]
          }]
        },
        {
          linkId: 'nested', type: 'group', item: [{
            linkId: 'dates', type: 'date', repeats: true,
            initial: [{ valueDate: '2026-12-09' }, { valueDate: '2026-12-10' }]
          }]
        },
        { linkId: 'status', type: 'string', initial: [{ valueString: 'Pending' }] }
      ]
    }]);

    await expect(page.locator('#formContainer input[id^="defaults/"]')).toHaveCount(4);
    await expect(page.locator('#formContainer nz-date-picker[id^="dates/"]')).toHaveCount(4);
    for (const repetition of [1, 2]) {
      await expect(byId(page, `defaults/${repetition}/1`)).toHaveValue('First');
      await expect(byId(page, `defaults/${repetition}/2`)).toHaveValue('Second');
      await expect(byId(page, `status/${repetition}/1`)).toHaveValue('Pending');
      for (const childRepetition of [1, 2]) {
        const choice = byId(page, `choice/${repetition}/${childRepetition}/1`);
        await expect(choice).toHaveValue('Yes');
        await choice.click();
        const options = page.locator('#lhc-tools-searchResults li');
        await expect(options).toHaveCount(2);
        await expect(options).toContainText(['Yes', 'No']);
        await choice.press('Escape');
      }
    }
    const choiceItem = { linkId: 'choice', answer: [{ valueCoding: coding }] };
    const expectedItems = [
      { linkId: 'given-name' },
      { linkId: 'family-name' },
      {
        linkId: 'defaults', answer: [
          { valueString: 'First', item: [choiceItem] },
          { valueString: 'Second', item: [choiceItem] }
        ]
      },
      {
        linkId: 'nested', item: [{
          linkId: 'dates', answer: [{ valueDate: '2026-12-09' }, { valueDate: '2026-12-10' }]
        }]
      },
      { linkId: 'status', answer: [{ valueString: 'Pending' }] }
    ];
    await expect.poll(() => getResponse(page)).toMatchObject({
      item: [
        { linkId: 'patient', item: expectedItems },
        { linkId: 'patient', item: expectedItems }
      ]
    });

    await byId(page, 'defaults/2/2').fill('Edited');
    await byId(page, 'defaults/2/2').press('Tab');
    await byId(page, 'status/2/1').fill('Reviewed');
    await byId(page, 'status/2/1').press('Tab');
    await expect(byId(page, 'defaults/2/2')).toHaveValue('Edited');
    await expect(byId(page, 'defaults/1/2')).toHaveValue('Second');
    await expect(page.locator('#formContainer input[id^="defaults/"]')).toHaveCount(4);
  });

  test('should initialize newly populated questions and preserve edits and manual additions', async ({ page }) => {
    const { linkId, text, repeats, extension } = populationQuestionnaire.item[0];
    await loadPopulationForm(page, [{
      linkId, text, repeats, extension, type: 'string', initial: [{ valueString: 'Initial' }]
    }]);
    await expect(page.locator('#formContainer input[id^="patient/"]')).toHaveCount(2);
    await expect(byId(page, 'patient/1')).toHaveValue('Initial');
    await expect(byId(page, 'patient/2')).toHaveValue('Initial');

    await byId(page, 'patient/1').fill('Edited');
    await byId(page, 'patient/1').press('Tab');
    await byId(page, 'add-patient/2').click();
    await expect(page.locator('#formContainer input[id^="patient/"]')).toHaveCount(3);
    await byId(page, 'patient/2').fill('');
    await byId(page, 'patient/2').press('Tab');

    await expect(page.locator('#formContainer input[id^="patient/"]')).toHaveCount(3);
    await expect(byId(page, 'patient/1')).toHaveValue('Edited');
    await expect(byId(page, 'patient/2')).toHaveValue('');
    await expect(byId(page, 'patient/3')).toHaveValue('');
    await expect.poll(() => getResponse(page)).toMatchObject({
      item: [{ linkId: 'patient', answer: [{ valueString: 'Edited' }] }]
    });
  });

  test('should populate groups with static defaults and blank questions without initial expressions', async ({ page }) => {
    await loadPopulationForm(page, [{
      ...populationQuestionnaire.item[0],
      item: [
        { linkId: 'status', type: 'string', initial: [{ valueString: 'Pending' }] },
        { linkId: 'notes', type: 'string' }
      ]
    }]);
    await expect(page.locator('#formContainer input[id^="status/"]')).toHaveCount(2);
    await expect(page.locator('#formContainer input[id^="notes/"]')).toHaveCount(2);
    for (const repetition of [1, 2]) {
      await expect(byId(page, `status/${repetition}/1`)).toHaveValue('Pending');
      await expect(byId(page, `notes/${repetition}/1`)).toHaveValue('');
    }
  });

  test('should not apply defaults or add repetitions when loading saved answers', async ({ page }) => {
    const group = populationQuestionnaire.item[0];
    const response = {
      resourceType: 'QuestionnaireResponse', status: 'in-progress',
      item: [{
        linkId: 'patient',
        item: [
          { linkId: 'given-name', answer: [{ valueString: 'Alice' }] },
          { linkId: 'consent' }
        ]
      }]
    };
    await loadPopulationForm(page, [{
      ...group,
      item: [...group.item, {
        linkId: 'consent', type: 'boolean', initial: [{ valueBoolean: true }]
      }]
    }], response);
    await expect(page.locator('#formContainer input[id^="given-name/"]')).toHaveCount(1);
    await expect(byId(page, 'given-name/1/1')).toHaveValue('Alice');
    await expect(byId(page, 'family-name/1/1')).toHaveValue('');
    await expect(byId(page, answerId('consent/1/1', 'null')).locator('input')).toBeChecked();
    const exported = await getResponse(page);
    expect(exported).toMatchObject({
      item: [{
        linkId: 'patient',
        item: [
          { linkId: 'given-name', answer: [{ valueString: 'Alice' }] }
        ]
      }]
    });
  });

  test('should initialize population-created descendants of a manually added group on a saved form', async ({ page }) => {
    await loadPopulationForm(page, [{
      linkId: 'outer', text: 'Outer group', type: 'group', repeats: true,
      item: [{
        linkId: 'pop', text: 'Automatically populated child group', type: 'group', repeats: true,
        extension: [{
          url: 'http://hl7.org/fhir/uv/sdc/StructureDefinition/sdc-questionnaire-itemPopulationContext',
          valueExpression: {
            name: 'sampleResource', language: 'text/fhirpath',
            expression: '%questionnaire | %resource'
          }
        }],
        item: [{
          linkId: 'default', text: 'Static default', type: 'string',
          initial: [{ valueString: 'Initial' }]
        }]
      }]
    }], {
      resourceType: 'QuestionnaireResponse', status: 'in-progress',
      item: [{
        linkId: 'outer', item: [{
          linkId: 'pop', item: [{
            linkId: 'default', answer: [{ valueString: 'Saved' }]
          }]
        }]
      }]
    });

    await expect(page.locator('#formContainer input[id^="default/"]')).toHaveCount(1);
    await expect(byId(page, 'default/1/1/1')).toHaveValue('Saved');
    await byId(page, 'add-outer/1').click();

    await expect(page.locator('#formContainer input[id^="default/"]')).toHaveCount(3);
    await expect(byId(page, 'default/2/1/1')).toHaveValue('Initial');
    await expect(byId(page, 'default/2/2/1')).toHaveValue('Initial');
    await expect(byId(page, 'default/1/1/1')).toHaveValue('Saved');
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
