import { test, expect } from '@playwright/test';
import * as fs from 'fs';
import { byId, addFormToPage, pressCypressKeys, waitForLFormsReady } from '../../support/lforms-helpers';

test.describe('Template based extraction', () => {
  test.beforeEach(async ({ page }) => {
    await page.goto('/test/pages/addFormToPageTest.html');
    await waitForLFormsReady(page);
  });

  test('should work on templateExtract', async ({ page }) => {
    await addFormToPage(page, 'questionnaire-extract-complex-template.json', 'formContainer', { fhirVersion: 'R4' });
    // Fill out the form before extracting.
    await byId(page, 'given/1/1/1').fill('Adam');
    await byId(page, 'family/1/1/1').fill('Xie');
    const gender = byId(page, 'gender/1/1');
    await gender.click();
    await pressCypressKeys(gender, '{downArrow}{enter}');
    await byId(page, 'ihi/1/1').fill('111');
    await byId(page, 'mobile-phone/1/1').fill('123');
    await byId(page, 'height/1/1').fill('44');
    await byId(page, 'weight/1/1').fill('55');

    const bundle = await page.evaluate(() =>
      (window as any).LForms.Util.getFormFHIRData('QuestionnaireResponse', 'R4', null, { extract: true })
    );
    expect(bundle.length).toBe(2);
    expect(bundle[0].resourceType).toBe('QuestionnaireResponse');
    expect(bundle[1].resourceType).toBe('Bundle');
    expect(bundle[1].entry.length).toBe(3);

    const patient = bundle[1].entry[0].resource;
    expect(patient.resourceType).toBe('Patient');
    expect(patient.identifier).toEqual([{
      type: { text: 'National Identifier (IHI)' },
      system: 'http://example.org/nhio',
      value: '111'
    }]);
    expect(patient.name).toEqual([{
      text: 'Adam Xie',
      family: 'Xie',
      given: ['Adam']
    }]);
    expect(patient.telecom).toEqual([{
      system: 'phone',
      use: 'mobile',
      value: '123'
    }]);
    expect(patient.gender).toBe('male');
    // Properties that start with an underscore should have been removed.
    expect(patient._gender).toBeUndefined();
    expect(bundle[1].entry[0].request).toEqual({ method: 'POST', url: 'Patient' });

    const height = bundle[1].entry[1].resource;
    expect(height.resourceType).toBe('Observation');
    expect(height.valueQuantity).toEqual({
      unit: 'cm', system: 'http://unitsofmeasure.org', code: 'cm', value: 4400
    });
    expect(height._valueQuantity).toBeUndefined();
    // Patient fullUrl reference.
    expect(height.subject).toBe(bundle[1].entry[0].fullUrl);
    expect(height.issued).toBe(bundle[0].authored);
    expect(height.effectiveDateTime).toBe(bundle[0].authored);
    expect(height._effectiveDateTime).toBeUndefined();
    // FHIRPath expression evaluated on %resource.id.
    // Should match the QuestionnaireResponse id.
    expect(height.derivedFrom[0].reference).toBe(`QuestionnaireResponse/${bundle[0].id}`);
    expect(bundle[1].entry[1].request).toEqual({ method: 'POST', url: 'Observation' });

    const weight = bundle[1].entry[2].resource;
    expect(weight.resourceType).toBe('Observation');
    expect(weight.valueQuantity).toEqual({
      unit: 'kg', system: 'http://unitsofmeasure.org', code: 'kg', value: 55
    });
    expect(weight._valueQuantity).toBeUndefined();
    // Patient fullUrl reference.
    expect(weight.subject).toBe(bundle[1].entry[0].fullUrl);
    expect(weight.issued).toBe(bundle[0].authored);
    expect(weight.effectiveDateTime).toBe(bundle[0].authored);
    expect(weight._effectiveDateTime).toBeUndefined();
    // FHIRPath expression evaluated on %resource.id.
    // Should match the QuestionnaireResponse id.
    expect(weight.derivedFrom[0].reference).toBe(`QuestionnaireResponse/${bundle[0].id}`);
    // templateExtractContext extension should have been removed.
    expect(weight.derivedFrom[0].extension).toBeUndefined();
    // Other extensions not related to template extract should be kept.
    expect(weight.extension).toEqual([{ url: 'test extension url', valueString: 'test extension value' }]);
    expect(bundle[1].entry[2].request).toEqual({ method: 'POST', url: 'Observation' });

    // Clear the weight field and the weight field should be removed from the extracted bundle
    // due to templateExtractContext extension.
    await byId(page, 'weight/1/1').fill('');
    const bundle2 = await page.evaluate(() =>
      (window as any).LForms.Util.getFormFHIRData('QuestionnaireResponse', 'R4', null, { extract: true })
    );
    expect(bundle2.length).toBe(2);
    expect(bundle2[0].resourceType).toBe('QuestionnaireResponse');
    expect(bundle2[1].resourceType).toBe('Bundle');
    expect(bundle2[1].entry.length).toBe(2);
  });

  test('should process multiple templateExtract defined on the same item', async ({ page }) => {
    await addFormToPage(page, 'questionnaire-extract-multiple-templateExtract-on-the-same-item.json', 'formContainer', { fhirVersion: 'R4' });
    await byId(page, 'med-name/1/1').fill('Aspirin');
    await byId(page, 'med-dosage/1/1').fill('81mg once daily');
    await byId(page, 'add-med-group/1').click();
    await byId(page, 'med-name/2/1').fill('Metformin');
    await byId(page, 'med-dosage/2/1').fill('500mg twice daily');

    const bundle = await page.evaluate(() =>
      (window as any).LForms.Util.getFormFHIRData('QuestionnaireResponse', 'R4', null, { extract: true })
    );
    expect(bundle.length).toBe(2);
    expect(bundle[0].resourceType).toBe('QuestionnaireResponse');
    expect(bundle[1].resourceType).toBe('Bundle');
    expect(bundle[1].entry.length).toBe(4);

    // For each medicine group, both a Medication and a MedicationStatement should be extracted.
    const medications = bundle[1].entry.filter(entry => entry.resource.resourceType === 'Medication');
    const statements = bundle[1].entry.filter(entry => entry.resource.resourceType === 'MedicationStatement');
    expect(medications.length).toBe(2);
    expect(statements.length).toBe(2);
    expect(medications.map(entry => entry.resource.code)).toEqual([
      { text: 'Aspirin' },
      { text: 'Metformin' }
    ]);
    expect(statements.map(entry => entry.resource.dosage)).toEqual([
      [{ text: '81mg once daily' }],
      [{ text: '500mg twice daily' }]
    ]);
    for (let i = 0; i < medications.length; i++) {
      expect(medications[i].fullUrl).toEqual(expect.any(String));
      expect(medications[i].fullUrl).not.toBe('');
      // MedicationStatement's medicationReference should match medication's fullUrl,
      // which is generated through extractAllocateId.
      expect(statements[i].resource.medicationReference).toEqual({ reference: medications[i].fullUrl });
      expect(statements[i].resource.status).toBe('active');
      expect(medications[i].request).toEqual({ method: 'POST', url: 'Medication' });
      expect(statements[i].request).toEqual({ method: 'POST', url: 'MedicationStatement' });
    }
    // Two extractAllocateId generated fullUrl should not be the same.
    expect(medications[0].fullUrl).not.toBe(medications[1].fullUrl);
  });

  // Regression test cases for a malformed templateExtract.
  // A malformed templateExtract should be skipped, while valid siblings get extracted.
  for (const malformed of [
    { name: 'extension', subExtensions: undefined },
    { name: 'valueReference', subExtensions: [{ url: 'template' }] }
  ]) {
    test(`should skip templateExtract without ${malformed.name} and extract valid sibling templates`, async ({ page }) => {
      const questionnaire = JSON.parse(fs.readFileSync(
        'test/data/R4/questionnaire-extract-multiple-templateExtract-on-the-same-item.json', 'utf-8'));
      questionnaire.item[0].extension.splice(1, 0, {
        url: 'http://hl7.org/fhir/uv/sdc/StructureDefinition/sdc-questionnaire-templateExtract',
        ...(malformed.subExtensions && { extension: malformed.subExtensions })
      });
      await page.evaluate(async (questionnaire) => {
        await (window as any).LForms.Util.addFormToPage(questionnaire, 'formContainer', { fhirVersion: 'R4' });
      }, questionnaire);
      await expect(page.locator('#formContainer .lhc-form-title')).toBeVisible({ timeout: 10000 });
      await byId(page, 'med-name/1/1').fill('Aspirin');
      await byId(page, 'med-dosage/1/1').fill('81mg once daily');

      const bundle = await page.evaluate(() =>
        (window as any).LForms.Util.getFormFHIRData('QuestionnaireResponse', 'R4', null, { extract: true })
      );
      expect(bundle).toHaveLength(2);
      expect(bundle[1].resourceType).toBe('Bundle');
      expect(bundle[1].entry).toHaveLength(2);
      const [medication, statement] = bundle[1].entry;
      expect(medication.resource.resourceType).toBe('Medication');
      expect(medication.resource.code).toEqual({ text: 'Aspirin' });
      expect(medication.fullUrl).toEqual(expect.any(String));
      expect(medication.fullUrl).not.toBe('');
      expect(statement.resource.resourceType).toBe('MedicationStatement');
      expect(statement.resource.dosage).toEqual([{ text: '81mg once daily' }]);
      expect(statement.resource.medicationReference).toEqual({ reference: medication.fullUrl });
    });
  }

  test('should work on templateExtractBundle', async ({ page }) => {
    await addFormToPage(page, 'questionnaire-extract-complex-template-bundle.json', 'formContainer', { fhirVersion: 'R4' });
    // Fill out the form before extracting.
    await byId(page, 'given/1/1/1').fill('Adam');
    await byId(page, 'family/1/1/1').fill('Xie');
    const gender = byId(page, 'gender/1/1');
    await gender.click();
    await pressCypressKeys(gender, '{downArrow}{enter}');
    await byId(page, 'ihi/1/1').fill('111');
    await byId(page, 'mobile-phone/1/1').fill('123');
    await byId(page, 'height/1/1').fill('44');
    await byId(page, 'weight/1/1').fill('55');

    const bundle = await page.evaluate(() =>
      (window as any).LForms.Util.getFormFHIRData('QuestionnaireResponse', 'R4', null, { extract: true })
    );
    expect(bundle.length).toBe(2);
    expect(bundle[0].resourceType).toBe('QuestionnaireResponse');
    expect(bundle[1].resourceType).toBe('Bundle');
    expect(bundle[1].entry.length).toBe(3);

    const patient = bundle[1].entry[0].resource;
    expect(patient.resourceType).toBe('Patient');
    expect(patient.identifier).toEqual([{
      type: { text: 'National Identifier (IHI)' },
      system: 'http://example.org/nhio',
      value: '111'
    }]);
    expect(patient.name).toEqual([{ text: 'Adam Xie', family: 'Xie', given: ['Adam'] }]);
    expect(patient.telecom).toEqual([{ system: 'phone', use: 'mobile', value: '123' }]);
    expect(patient.gender).toBe('male');
    // Properties that start with an underscore should have been removed.
    expect(patient._gender).toBeUndefined();
    expect(bundle[1].entry[0].request).toEqual({
      method: 'POST', url: 'Patient', ifMatch: `Patient?_name=${bundle[1].entry[0].fullUrl}`
    });

    const height = bundle[1].entry[1].resource;
    expect(height.resourceType).toBe('Observation');
    expect(height.valueQuantity).toEqual({ unit: 'cm', system: 'http://unitsofmeasure.org', code: 'cm', value: 4400 });
    expect(height._valueQuantity).toBeUndefined();
    // Patient fullUrl reference.
    expect(height.subject.reference).toBe(bundle[1].entry[0].fullUrl);
    expect(height.issued).toBe(bundle[0].authored);
    expect(height.effectiveDateTime).toBe(bundle[0].authored);
    expect(height._effectiveDateTime).toBeUndefined();
    // FHIRPath expression evaluated on %resource.id.
    // Should match the QuestionnaireResponse id.
    expect(height.derivedFrom[0].reference).toBe(`QuestionnaireResponse/${bundle[0].id}`);
    expect(bundle[1].entry[1].request).toEqual({ method: 'POST', url: 'Observation' });

    const weight = bundle[1].entry[2].resource;
    expect(weight.resourceType).toBe('Observation');
    expect(weight.valueQuantity).toEqual({ unit: 'kg', system: 'http://unitsofmeasure.org', code: 'kg', value: 55 });
    expect(weight._valueQuantity).toBeUndefined();
    // Patient fullUrl reference.
    expect(weight.subject.reference).toBe(bundle[1].entry[0].fullUrl);
    expect(weight.issued).toBe(bundle[0].authored);
    expect(weight.effectiveDateTime).toBe(bundle[0].authored);
    expect(weight._effectiveDateTime).toBeUndefined();
    // FHIRPath expression evaluated on %resource.id.
    // Should match the QuestionnaireResponse id.
    expect(weight.derivedFrom[0].reference).toBe(`QuestionnaireResponse/${bundle[0].id}`);
    expect(bundle[1].entry[2].request).toEqual({ method: 'POST', url: 'Observation' });
  });

  test('should work on a questionnaire with both templateExtract and templateExtractBundle', async ({ page }) => {
    await addFormToPage(page, 'q-with-template-extraction.json', 'formContainer', { fhirVersion: 'STU3' });
    // Fill out the form before extracting.
    await byId(page, 'height/1/1').fill('44');
    await byId(page, 'weight/1/1').fill('55');

    const bundle = await page.evaluate(() =>
      (window as any).LForms.Util.getFormFHIRData('QuestionnaireResponse', 'STU3', null, { extract: true })
    );
    expect(bundle.length).toBe(2);
    expect(bundle[0].resourceType).toBe('QuestionnaireResponse');
    expect(bundle[1].resourceType).toBe('Bundle');
    expect(bundle[1].entry.length).toBe(2);
    const weight = bundle[1].entry[0].resource;
    expect(weight.resourceType).toBe('Observation');
    expect(weight.valueQuantity).toEqual({ unit: 'kg', system: 'http://unitsofmeasure.org', code: 'kg', value: 55 });
    expect(weight._valueQuantity).toBeUndefined();
    const height2 = bundle[1].entry[1].resource;
    expect(height2.resourceType).toBe('Observation');
    expect(height2.valueQuantity).toEqual({ unit: 'cm', system: 'http://unitsofmeasure.org', code: 'cm', value: 4400 });
    expect(height2._valueQuantity).toBeUndefined();
  });

  test('should work if templateExtract extension is at root level', async ({ page }) => {
    await addFormToPage(page, 'questionnaire-extract-template-root-level.json', 'formContainer', { fhirVersion: 'R4' });
    // Fill out the form before extracting.
    await byId(page, 'height/1').fill('44');

    const bundle = await page.evaluate(() =>
      (window as any).LForms.Util.getFormFHIRData('QuestionnaireResponse', 'R4', null, { extract: true })
    );
    expect(bundle.length).toBe(2);
    expect(bundle[0].resourceType).toBe('QuestionnaireResponse');
    expect(bundle[1].resourceType).toBe('Bundle');
    expect(bundle[1].entry.length).toBe(1);
    const height = bundle[1].entry[0].resource;
    expect(height.resourceType).toBe('Observation');
    expect(height.valueQuantity).toEqual({ unit: 'cm', system: 'http://unitsofmeasure.org', code: 'cm', value: 4400 });
    expect(height._valueQuantity).toBeUndefined();
  });

  test('should allocate different values if extractAllocateId extension is defined on a repeating item', async ({ page }) => {
    await addFormToPage(page, 'questionnaire-extract-template-with-allocateId-on-repeating-item.json', 'formContainer', { fhirVersion: 'R4' });
    // Fill out the form before extracting.
    await byId(page, 'height/1/1').fill('44');
    await byId(page, 'add-height/1/1').click();
    await byId(page, 'height/1/2').fill('55');

    const bundle = await page.evaluate(() =>
      (window as any).LForms.Util.getFormFHIRData('QuestionnaireResponse', 'R4', null, { extract: true })
    );
    expect(bundle.length).toBe(2);
    expect(bundle[0].resourceType).toBe('QuestionnaireResponse');
    expect(bundle[1].resourceType).toBe('Bundle');
    expect(bundle[1].entry.length).toBe(2);
    const h1 = bundle[1].entry[0].resource;
    expect(h1.resourceType).toBe('Observation');
    expect(h1.subject).not.toBeNull();
    const h2 = bundle[1].entry[1].resource;
    expect(h2.resourceType).toBe('Observation');
    expect(h2.subject).not.toBeNull();
    // Different values are allocated to the two repeating items.
    expect(h1.subject).not.toBe(h2.subject);
  });

  test('should set request properties based on templateExtract subextensions', async ({ page }) => {
    await addFormToPage(page, 'questionnaire-extract-template-with-subextensions.json', 'formContainer', { fhirVersion: 'R4' });
    // Fill out the form before extracting.
    await byId(page, 'height/1/1').fill('44');

    const bundle = await page.evaluate(() =>
      (window as any).LForms.Util.getFormFHIRData('QuestionnaireResponse', 'R4', null, { extract: true })
    );
    expect(bundle.length).toBe(2);
    expect(bundle[0].resourceType).toBe('QuestionnaireResponse');
    expect(bundle[1].resourceType).toBe('Bundle');
    expect(bundle[1].entry.length).toBe(1);
    const height = bundle[1].entry[0].resource;
    expect(height.resourceType).toBe('Observation');
    expect(height.valueQuantity).toEqual({ unit: 'cm', system: 'http://unitsofmeasure.org', code: 'cm', value: 4400 });
    expect(height.id).not.toBeNull();
    expect(bundle[1].entry[0].fullUrl).toBe(height.id);
    const req = bundle[1].entry[0].request;
    expect(req.method).toBe('PUT');
    expect(req.url).toBe(`Observation/${height.id}`);
    expect(req.ifNoneMatch).toBe(height.id);
    const d = new Date();
    const today = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
    expect(req.ifModifiedSince).toBe(today);
    expect(req.ifMatch).toBe(height.id);
    expect(req.ifNoneExist).toBe(height.id);
  });

  test('should extract multiple items if templateExtractContext extension evaluates to multiple results', async ({ page }) => {
    await addFormToPage(page, 'questionnaire-extract-complex-template.json', 'formContainer', { fhirVersion: 'R4' });
    // Fill out the form before extracting.
    await byId(page, 'given/1/1/1').fill('a1');
    await byId(page, 'add-given/1/1/1').click();
    await byId(page, 'given/1/1/2').fill('a2');
    await byId(page, 'family/1/1/1').fill('aa');
    await byId(page, 'add-name/1/1').click();

    let bundle = await page.evaluate(() =>
      (window as any).LForms.Util.getFormFHIRData('QuestionnaireResponse', 'R4', null, { extract: true })
    );
    expect(bundle.length).toBe(2);
    expect(bundle[1].entry.length).toBe(2);
    const patient1 = bundle[1].entry[0].resource;
    expect(patient1.resourceType).toBe('Patient');
    // The second name is added but not filled out, so only one name entry is extracted.
    expect(patient1.name).toEqual([{ text: 'a1 a2 aa', family: 'aa', given: ['a1', 'a2'] }]);

    // Fill out another name entry
    await byId(page, 'given/1/2/1').fill('b1');
    await byId(page, 'add-given/1/2/1').click();
    await byId(page, 'given/1/2/2').fill('b2');
    await byId(page, 'family/1/2/1').fill('bb');

    bundle = await page.evaluate(() =>
      (window as any).LForms.Util.getFormFHIRData('QuestionnaireResponse', 'R4', null, { extract: true })
    );
    expect(bundle.length).toBe(2);
    expect(bundle[1].entry.length).toBe(2);
    const patient2 = bundle[1].entry[0].resource;
    expect(patient2.resourceType).toBe('Patient');
    // The second name is now filled out, so a templated "name" property is extracted for each name field.
    expect(patient2.name).toEqual([
      { text: 'a1 a2 aa', family: 'aa', given: ['a1', 'a2'] },
      { text: 'b1 b2 bb', family: 'bb', given: ['b1', 'b2'] }
    ]);
  });
});
