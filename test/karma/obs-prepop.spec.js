// Tests for Observation-based pre-population (observationLinkPeriod)
describe('observation prepopulation', () => {
  const serverVersions = {STU3: '3.0', R4: '4.0', R4B: '4.3', R5: '5.0'};
  const UCUM = 'http://unitsofmeasure.org';
  const UNIT_EXT = {
    url: 'http://hl7.org/fhir/StructureDefinition/questionnaire-unit',
    valueCoding: {system: UCUM, code: 'kg'}
  };
  const quantity = (value, unit) => ({
    valueQuantity: unit ? {value, unit, system: UCUM, code: unit} : {value}
  });
  let previousContext;

  beforeEach(() => {
    previousContext = LForms.fhirContext;
  });

  afterEach(() => {
    LForms.fhirContext = previousContext;
    delete LForms._serverFHIRReleaseID;
  });

  /**
   *  Prepopulates a form that has one item.
   * @param fhirVersion the FHIR version of the form and the server
   * @param item the fields of the item which vary between tests
   * @param obsValues the value fields of the Observations, most recent first,
   *  which is the order requested from the server.
   * @return a promise resolving to the LForms item
   */
  async function prepopulate(fhirVersion, item, obsValues) {
    const questionnaire = {
      resourceType: 'Questionnaire',
      status: 'draft',
      title: 'Prepopulation',
      item: [{
        linkId: 'q1',
        text: 'Q1',
        code: [{system: 'http://loinc.org', code: '72514-3'}],
        ...item,
        extension: [{
          url: 'http://hl7.org/fhir/uv/sdc/StructureDefinition/sdc-questionnaire-observationLinkPeriod',
          valueDuration: {value: 1, unit: 'year', system: UCUM, code: 'a'}
        }, ...(item.extension || [])]
      }]
    };
    const entry = obsValues.map(value =>
      ({resource: {resourceType: 'Observation', status: 'final', ...value}}));
    LForms.Util.setFHIRContext({
      getFhirVersion: () => Promise.resolve(serverVersions[fhirVersion]),
      patient: {request: () => Promise.resolve({resourceType: 'Bundle', entry})}
    });
    const lfData = new LForms.LFormsData(
      LForms.Util.convertFHIRQuestionnaireToLForms(questionnaire, fhirVersion));
    await lfData.loadFHIRResources(true);
    return lfData.items[0];
  }

  Object.keys(LForms.Util.FHIRSupport).forEach(fhirVersion => {
    describe(fhirVersion, () => {
      it('should use a most recent valueInteger of 0', async () => {
        const item = await prepopulate(fhirVersion, {type: 'integer'},
          [{valueInteger: 0}, {valueInteger: 8}]);
        assert.strictEqual(item.value, 0);
      });

      it('should use a most recent valueQuantity of 0', async () => {
        for (const type of ['integer', 'decimal']) {
          const item = await prepopulate(fhirVersion, {type}, [quantity(0), quantity(8)]);
          assert.strictEqual(item.value, 0, type);
        }
      });

      it('should use a most recent valueQuantity of 0 which needs a unit conversion', async () => {
        const item = await prepopulate(fhirVersion, {type: 'decimal', extension: [UNIT_EXT]},
          [quantity(0, 'g'), quantity(8, 'kg')]);
        assert.strictEqual(item.value, 0);
        assert.equal(item.unit.code, 'kg');
      });

      it('should use a most recent valueBoolean of false', async () => {
        const item = await prepopulate(fhirVersion, {type: 'boolean'},
          [{valueBoolean: false}, {valueBoolean: true}]);
        assert.strictEqual(item.value, false);
      });

      it('should use the most recent value when it is not 0 or false', async () => {
        let item = await prepopulate(fhirVersion, {type: 'integer'},
          [{valueInteger: 3}, {valueInteger: 8}]);
        assert.strictEqual(item.value, 3);
        item = await prepopulate(fhirVersion, {type: 'boolean'},
          [{valueBoolean: true}, {valueBoolean: false}]);
        assert.strictEqual(item.value, true);
      });

      it('should skip an Observation without a value', async () => {
        const item = await prepopulate(fhirVersion, {type: 'integer'}, [{}, {valueInteger: 8}]);
        assert.strictEqual(item.value, 8);
      });

      it('should skip an Observation without a value when the item is already false', async () => {
        // A required check-box with an initial value is false, not empty, when unchecked.
        const item = await prepopulate(fhirVersion, {
          type: 'boolean',
          required: true,
          extension: [{
            url: 'http://hl7.org/fhir/StructureDefinition/questionnaire-itemControl',
            valueCodeableConcept: {coding: [{
              system: 'http://hl7.org/fhir/questionnaire-item-control', code: 'check-box'
            }]}
          }],
          ...(fhirVersion === 'STU3' ? {initialBoolean: false} : {initial: [{valueBoolean: false}]})
        }, [{}, {valueBoolean: true}]);
        assert.strictEqual(item.value, true);
      });
    });
  });
});
