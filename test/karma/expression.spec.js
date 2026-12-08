// Tests for ExpressionProcessor
describe('ExpressionProcessor', function () {
  describe('itemPopulationContext', function() {
    let questionnaire, repeatingQuestionnaire, repeatingItemsQuestionnaire, container;

    before(async function() {
      [questionnaire, repeatingQuestionnaire, repeatingItemsQuestionnaire] = await Promise.all([
        LForms.jQuery.get('test/data/R4/questionnaire-itemPopulationContext.json'),
        LForms.jQuery.get('test/data/R4/questionnaire-itemPopulationContext-repeating.json'),
        LForms.jQuery.get('test/data/R4/questionnaire-itemPopulationContext-repeating-items.json')
      ]);
    });

    beforeEach(function() {
      container = document.createElement('div');
      document.body.appendChild(container);
    });

    afterEach(function() {
      LForms.Util.removeFormsFromPage(container);
      container.remove();
      restoreOriginalFetch();
    });

    function createForm(q = questionnaire) {
      return new LForms.LFormsData(
        LForms.Util.convertFHIRQuestionnaireToLForms(LForms.Util.deepCopy(q), 'R4'));
    }

    ['R4', 'R5'].forEach(function(version) {
      it('should render the prepopulated names in ' + version, async function() {
        await LForms.Util.addFormToPage(questionnaire, container, {fhirVersion: version});
        assert.equal(container.querySelector('input[id="given-name/1/1"]').value, 'Jane');
        assert.equal(container.querySelector('input[id="family-name/1/1"]').value, 'Doe');
        const qr = LForms.Util.getFormFHIRData('QuestionnaireResponse', version, container);
        assert.isUndefined(qr.item[0].answer);
        assert.equal(qr.item[0].item[0].answer[0].valueString, 'Jane');
        assert.equal(qr.item[0].item[1].answer[0].valueString, 'Doe');
        const exported = LForms.Util.getFormFHIRData('Questionnaire', version, container);
        assert.deepEqual(exported.item[0].extension, questionnaire.item[0].extension);
      });
    });

    it('should preserve saved answers, including an unanswered question', async function() {
      const response = {
        resourceType: 'QuestionnaireResponse',
        status: 'in-progress',
        item: [{
          linkId: 'patient',
          item: [
            {linkId: 'given-name', answer: [{valueString: 'Alice'}]},
            {linkId: 'family-name'}
          ]
        }]
      };
      const definition = LForms.Util.convertFHIRQuestionnaireToLForms(
        LForms.Util.deepCopy(questionnaire), 'R4');
      const merged = LForms.Util.mergeFHIRDataIntoLForms(response, definition, 'R4');
      await LForms.Util.addFormToPage(merged, container);
      assert.equal(container.querySelector('input[id="given-name/1/1"]').value, 'Alice');
      assert.equal(container.querySelector('input[id="family-name/1/1"]').value, '');
    });

    it('should not rerun population contexts or overwrite edits after initialization', async function() {
      const form = createForm();
      await form._expressionProcessor.runCalculations(true);
      const group = form.items[0];
      group.items[0].value = 'Alice';
      group._exprExtensions[0].valueExpression.expression = '{}';
      await form._expressionProcessor.runCalculations(false);
      assert.equal(group.items[0].value, 'Alice');
      assert.equal(group.items[1].value, 'Doe');
      assert.equal(group._fhirVariables.patientContext.id, 'example-patient');
      assert.isUndefined(form._fhirVariables.patientContext);
    });

    it('should initialize a Questionnaire-level context even without initialExpression', async function() {
      const q = LForms.Util.deepCopy(questionnaire);
      q.extension = q.item[0].extension;
      delete q.item[0].extension;
      q.item[0].item.forEach(item => delete item.extension);
      const form = createForm(q);
      assert.isTrue(form._hasInitialExpr);
      await form._expressionProcessor.runCalculations(true);
      assert.equal(form._fhirVariables.patientContext.id, 'example-patient');
      assert.isUndefined(form.value);
    });

    it('should leave names blank for an empty context', async function() {
      const q = LForms.Util.deepCopy(questionnaire);
      q.item[0].extension[0].valueExpression.expression = '{}';
      const form = createForm(q);
      await form._expressionProcessor.runCalculations(true);
      assert.deepEqual(form.items[0]._fhirVariables.patientContext, []);
      assert.isEmpty(form.getItemValues(form.items[0].items[0]));
      assert.isEmpty(form.getItemValues(form.items[0].items[1]));
    });

    ['text/fhirpath', 'application/x-fhir-query'].forEach(function(language) {
      it('should await an asynchronous ' + language + ' context before finishing population', async function() {
        const q = LForms.Util.deepCopy(questionnaire);
        const expression = q.item[0].extension[0].valueExpression;
        expression.language = language;
        if (language === 'application/x-fhir-query') {
          expression.expression = 'https://example.org/fhir/Patient?_id=example-patient';
          mockFetchResults([[/https:\/\/example\.org\/fhir\/Patient/, {
            resourceType: 'Bundle',
            type: 'searchset',
            entry: [
              {search: {mode: 'match'}, resource: q.contained[0]},
              {search: {mode: 'include'}, resource: {resourceType: 'Organization', id: 'other'}}
            ]
          }]]);
        }
        const form = createForm(q);
        const processor = form._expressionProcessor;
        if (language === 'text/fhirpath') {
          const evaluate = processor._evaluateFHIRPath.bind(processor);
          processor._evaluateFHIRPath = (item, expr, contextName) => {
            const result = evaluate(item, expr, contextName);
            return expr === expression.expression ? Promise.resolve(result) : result;
          };
        }
        await processor.runCalculations(true);
        assert.equal(form.items[0].items[0].value, 'Jane');
        assert.equal(form.items[0].items[1].value, 'Doe');
        assert.isUndefined(form.items[0].value);
      });
    });

    it('should reject unnamed contexts and multiple resources without a repeating item', function() {
      const q = LForms.Util.deepCopy(questionnaire);
      const expression = q.item[0].extension[0].valueExpression;
      delete expression.name;
      assert.throws(() => createForm(q)._expressionProcessor.runCalculations(true),
        'itemPopulationContext requires an expression name');
      expression.name = 'patientContext';
      expression.expression = '%questionnaire.contained.ofType(Patient)';
      q.contained.push({resourceType: 'Patient', id: 'another-patient'});
      assert.throws(() => createForm(q)._expressionProcessor.runCalculations(true),
        'Multiple resources from itemPopulationContext require a repeating item');
    });

    describe('repeating groups', function() {
      ['R4', 'R5'].forEach(function(version) {
        it('should render and export one group per Patient in ' + version, async function() {
          await LForms.Util.addFormToPage(repeatingQuestionnaire, container, {fhirVersion: version});
          assert.equal(container.querySelector('input[id="given-name/1/1"]').value, 'Jane');
          assert.equal(container.querySelector('input[id="family-name/1/1"]').value, 'Doe');
          assert.equal(container.querySelector('input[id="given-name/2/1"]').value, 'John');
          assert.equal(container.querySelector('input[id="family-name/2/1"]').value, 'Smith');
          const qr = LForms.Util.getFormFHIRData('QuestionnaireResponse', version, container);
          assert.lengthOf(qr.item, 2);
          assert.deepEqual(qr.item.map(group => group.item.map(item => item.answer[0].valueString)),
            [['Jane', 'Doe'], ['John', 'Smith']]);
          qr.item.forEach(group => assert.isUndefined(group.answer));
          const exported = LForms.Util.getFormFHIRData('Questionnaire', version, container);
          assert.lengthOf(exported.item, 1);
          assert.isTrue(exported.item[0].repeats);
          assert.deepEqual(exported.item[0].extension, repeatingQuestionnaire.item[0].extension);
        });
      });

      it('should remain stable on another initialization pass and preserve later edits and removals', async function() {
        const form = createForm(repeatingQuestionnaire);
        const processor = form._expressionProcessor;
        await processor.runCalculations(true);
        await processor.runCalculations(true);
        assert.lengthOf(form.items, 2);
        assert.deepEqual(form.items.map(group => group._fhirVariables.patientContext.id),
          ['example-patient-1', 'example-patient-2']);
        form.items[0].items[0].value = 'Alice';
        form.removeRepeatingItems(form.items[1]);
        await processor.runCalculations(false);
        assert.lengthOf(form.items, 1);
        assert.equal(form.items[0].items[0].value, 'Alice');
        const added = form.addRepeatingItems(form.items[0]);
        await processor.runCalculations(false);
        assert.lengthOf(form.items, 2);
        assert.isEmpty(form.getItemValues(added.items[0]));
        assert.isEmpty(form.getItemValues(added.items[1]));
      });

      it('should not add population groups when loading a saved response', async function() {
        const response = {
          resourceType: 'QuestionnaireResponse',
          status: 'in-progress',
          item: [{
            linkId: 'patient',
            item: [{linkId: 'given-name', answer: [{valueString: 'Alice'}]}]
          }]
        };
        const definition = LForms.Util.convertFHIRQuestionnaireToLForms(
          LForms.Util.deepCopy(repeatingQuestionnaire), 'R4');
        const merged = LForms.Util.mergeFHIRDataIntoLForms(response, definition, 'R4');
        await LForms.Util.addFormToPage(merged, container);
        assert.equal(container.querySelector('input[id="given-name/1/1"]').value, 'Alice');
        assert.equal(container.querySelector('input[id="family-name/1/1"]').value, '');
        assert.isNull(container.querySelector('input[id="given-name/2/1"]'));
      });

      it('should resize to one group or an empty editable group as the context changes', async function() {
        const form = createForm(repeatingQuestionnaire);
        const processor = form._expressionProcessor;
        await processor.runCalculations(true);
        const expression = form.items[0]._exprExtensions[0].valueExpression;
        expression.expression += ".where(id = 'example-patient-2')";
        await processor.runCalculations(true);
        assert.lengthOf(form.items, 1);
        assert.equal(form.items[0].items[0].value, 'John');
        expression.expression = '{}';
        await processor.runCalculations(true);
        assert.lengthOf(form.items, 1);
        assert.deepEqual(form.items[0]._fhirVariables.patientContext, []);
        form.items[0].items.forEach(item => assert.isEmpty(form.getItemValues(item)));
      });

      ['text/fhirpath', 'application/x-fhir-query'].forEach(function(language) {
        it('should populate all groups from an asynchronous ' + language + ' result', async function() {
          const q = LForms.Util.deepCopy(repeatingQuestionnaire);
          const expression = q.item[0].extension[0].valueExpression;
          expression.language = language;
          if (language === 'application/x-fhir-query') {
            expression.expression = 'https://example.org/fhir/Patient';
            mockFetchResults([[/https:\/\/example\.org\/fhir\/Patient/, {
              resourceType: 'Bundle',
              type: 'searchset',
              entry: q.contained.map(resource => ({resource, search: {mode: 'match'}}))
            }]]);
          }
          const form = createForm(q);
          const processor = form._expressionProcessor;
          if (language === 'text/fhirpath') {
            const evaluate = processor._evaluateFHIRPath.bind(processor);
            processor._evaluateFHIRPath = (item, expr, contextName) => {
              const result = evaluate(item, expr, contextName);
              return expr === expression.expression ? Promise.resolve(result) : result;
            };
          }
          await processor.runCalculations(true);
          assert.lengthOf(form.items, 2);
          assert.deepEqual(form.items.map(group => group.items.map(item => item.value)),
            [['Jane', 'Doe'], ['John', 'Smith']]);
        });
      });

      ['text/fhirpath', 'application/x-fhir-query'].forEach(function(language) {
        it('should scope nested populations with shadowed names under a ' + language + ' context', async function() {
          const q = LForms.Util.deepCopy(repeatingQuestionnaire);
          q.contained.push(...[
            ['relative-1', 'example-patient-1', 'Alice'],
            ['relative-2', 'example-patient-1', 'Bob'],
            ['relative-3', 'example-patient-2', 'Carol']
          ].map(([id, patient, given]) => ({
            resourceType: 'RelatedPerson', id,
            patient: {reference: 'Patient/' + patient},
            name: [{given: [given]}]
          })));
          const nestedGroup = LForms.Util.deepCopy(q.item[0]);
          nestedGroup.linkId = 'relative';
          nestedGroup.text = 'Relative';
          nestedGroup.extension[0].valueExpression.expression =
            "%questionnaire.contained.ofType(RelatedPerson).where(patient.reference = ('Patient/' & %patientContext.id))";
          nestedGroup.item.forEach(item => item.linkId = 'relative-' + item.linkId);
          q.item[0].item.push(nestedGroup);
          if (language === 'application/x-fhir-query') {
            Object.assign(q.item[0].extension[0].valueExpression, {
              language, expression: 'https://example.org/fhir/Patient'
            });
            mockFetchResults([[/https:\/\/example\.org\/fhir\/Patient/, {
              resourceType: 'Bundle', type: 'searchset',
              entry: q.contained.filter(resource => resource.resourceType === 'Patient')
                .map(resource => ({resource}))
            }]]);
          }
          const form = createForm(q);
          await form._expressionProcessor.runCalculations(true);
          assert.lengthOf(form.items, 2);
          assert.deepEqual(form.items.map(group => group.items[0].value), ['Jane', 'John']);
          assert.deepEqual(form.items.map(group => group.items
            .filter(item => item.linkId === 'relative')
            .map(relative => relative.items[0].value)), [['Alice', 'Bob'], ['Carol']]);
        });
      });

      it('should report other population errors even when an asynchronous query adds groups', async function() {
        const q = LForms.Util.deepCopy(repeatingQuestionnaire);
        Object.assign(q.item[0].extension[0].valueExpression, {
          language: 'application/x-fhir-query',
          expression: 'https://example.org/fhir/Patient'
        });
        const invalidGroup = LForms.Util.deepCopy(q.item[0]);
        invalidGroup.linkId = 'non-repeating';
        invalidGroup.repeats = false;
        invalidGroup.item.forEach(item => item.linkId = 'non-repeating-' + item.linkId);
        q.item.push(invalidGroup);
        mockFetchResults([[/https:\/\/example\.org\/fhir\/Patient/, {
          resourceType: 'Bundle', type: 'searchset',
          entry: q.contained.map(resource => ({resource}))
        }]]);
        const form = createForm(q);
        let failure;
        try {
          await form._expressionProcessor.runCalculations(true);
        }
        catch (error) {
          failure = error;
        }
        assert.instanceOf(failure, Error);
        assert.include(failure.message, 'Multiple resources from itemPopulationContext require a repeating item');
      });
    });

    describe('repeating questions', function() {
      ['R4', 'R5'].forEach(function(version) {
        it('should render per-resource answers and export their child items in ' + version, async function() {
          await LForms.Util.addFormToPage(repeatingItemsQuestionnaire, container, {fhirVersion: version});
          assert.equal(container.querySelector('input[id="given-name/1"]').value, 'Jane');
          assert.equal(container.querySelector('input[id="given-name/2"]').value, 'John');
          assert.equal(container.querySelector('input[id="family-name/1/1"]').value, 'Doe');
          assert.equal(container.querySelector('input[id="family-name/2/1"]').value, 'Smith');
          const qr = LForms.Util.getFormFHIRData('QuestionnaireResponse', version, container);
          assert.lengthOf(qr.item, 1);
          assert.deepEqual(qr.item[0].answer.map(answer =>
            [answer.valueString, answer.item[0].answer[0].valueString]),
            [['Jane', 'Doe'], ['John', 'Smith']]);
          const exported = LForms.Util.getFormFHIRData('Questionnaire', version, container);
          assert.lengthOf(exported.item, 1);
          assert.isTrue(exported.item[0].repeats);
          assert.deepEqual(exported.item[0].extension, repeatingItemsQuestionnaire.item[0].extension);
        });
      });

      it('should keep an empty answer associated with its resource without removing other repetitions', async function() {
        const q = LForms.Util.deepCopy(repeatingItemsQuestionnaire);
        delete q.contained[0].name[0].given;
        const form = createForm(q);
        await form._expressionProcessor.runCalculations(true);
        assert.lengthOf(form.items, 2);
        assert.isEmpty(form.getItemValues(form.items[0], true));
        assert.equal(form.items[0].items[0].value, 'Doe');
        assert.equal(form.items[1].value, 'John');
        assert.equal(form.items[1].items[0].value, 'Smith');
        form.items[0]._exprExtensions[0].valueExpression.expression = '{}';
        await form._expressionProcessor.runCalculations(true);
        assert.lengthOf(form.items, 1);
        assert.isEmpty(form.getItemValues(form.items[0]));
        assert.isEmpty(form.getItemValues(form.items[0].items[0]));
      });

      ['text/fhirpath', 'application/x-fhir-query'].forEach(function(language) {
        it('should populate independent answers after an asynchronous ' + language + ' context', async function() {
          const q = LForms.Util.deepCopy(repeatingItemsQuestionnaire);
          const expression = q.item[0].extension[0].valueExpression;
          expression.language = language;
          if (language === 'application/x-fhir-query') {
            expression.expression = 'https://example.org/fhir/Patient';
            mockFetchResults([[/https:\/\/example\.org\/fhir\/Patient/, {
              resourceType: 'Bundle', type: 'searchset',
              entry: q.contained.map(resource => ({resource}))
            }]]);
          }
          const form = createForm(q);
          const processor = form._expressionProcessor;
          if (language === 'text/fhirpath') {
            const evaluate = processor._evaluateFHIRPath.bind(processor);
            processor._evaluateFHIRPath = (...args) => Promise.resolve(evaluate(...args));
          }
          await processor.runCalculations(true);
          assert.deepEqual(form.items.map(item => [item.value, item.items[0].value]),
            [['Jane', 'Doe'], ['John', 'Smith']]);
          await processor.runCalculations(true);
          assert.deepEqual(form.items.map(item => item.value), ['Jane', 'John']);
          form.items[0].value = 'Alice';
          form.removeRepeatingItems(form.items[1]);
          await processor.runCalculations(false);
          assert.lengthOf(form.items, 1);
          assert.equal(form.items[0].value, 'Alice');
        });
      });

      it('should preserve saved repeating answers instead of repopulating', async function() {
        const response = {
          resourceType: 'QuestionnaireResponse', status: 'in-progress',
          item: [{linkId: 'given-name', answer: [
            {valueString: 'Alice'}, {valueString: 'Bob'}, {valueString: 'Carol'}
          ]}]
        };
        const definition = LForms.Util.convertFHIRQuestionnaireToLForms(
          LForms.Util.deepCopy(repeatingItemsQuestionnaire), 'R4');
        await LForms.Util.addFormToPage(
          LForms.Util.mergeFHIRDataIntoLForms(response, definition, 'R4'), container);
        const qr = LForms.Util.getFormFHIRData('QuestionnaireResponse', 'R4', container);
        assert.deepEqual(qr.item[0].answer.map(answer => answer.valueString), ['Alice', 'Bob', 'Carol']);
      });

      it('should track calculated answers and user edits independently per population context', async function() {
        const q = LForms.Util.deepCopy(repeatingItemsQuestionnaire);
        q.item[0].extension[1].url = LForms.FHIR.R4.SDC.fhirExtCalculatedExp;
        const form = createForm(q);
        await form._expressionProcessor.runCalculations(true);
        assert.deepEqual(form.items.map(item => item.value), ['Jane', 'John']);
        form.items[0].value = 'Alice';
        form.items[1]._fhirVariables.patientContext.name[0].given[0] = 'Jack';
        await form._expressionProcessor.runCalculations(false);
        assert.deepEqual(form.items.map(item => item.value), ['Alice', 'Jack']);
      });

      ['string', 'choice'].forEach(function(type) {
        it('should populate separate single-answer controls for repeating ' + type + ' lists', async function() {
          const q = LForms.Util.deepCopy(repeatingItemsQuestionnaire);
          q.item[0].type = type;
          if (type === 'string') {
            q.item[0].answerOption = [{valueString: 'Jane'}, {valueString: 'John'}];
          }
          else {
            const codings = [{code: 'J', display: 'Jane'}, {code: 'K', display: 'John'}];
            q.contained.forEach((patient, index) => patient.maritalStatus = {coding: [codings[index]]});
            q.item[0].answerOption = codings.map(valueCoding => ({valueCoding}));
            q.item[0].extension[1].valueExpression.expression = '%patientContext.maritalStatus.coding.first()';
          }
          await LForms.Util.addFormToPage(q, container, {fhirVersion: 'R4'});
          assert.equal(container.querySelector('input[id="given-name/1"]').value, 'Jane');
          assert.equal(container.querySelector('input[id="given-name/2"]').value, 'John');
          const qr = LForms.Util.getFormFHIRData('QuestionnaireResponse', 'R4', container);
          assert.lengthOf(qr.item[0].answer, 2);
          assert.deepEqual(qr.item[0].answer.map(answer => answer.item[0].answer[0].valueString),
            ['Doe', 'Smith']);
          if (type === 'choice')
            assert.deepEqual(qr.item[0].answer.map(answer => answer.valueCoding.code), ['J', 'K']);
          else
            assert.deepEqual(qr.item[0].answer.map(answer => answer.valueString), ['Jane', 'John']);
        });
      });
    });
  });

  describe('%qitem', function() {
    it('should be supported', function(done) {
      // Test by checking that QR.item.answer.value works to return a value (as
      // opposed to "valueString", which is what it would be without model information).
      var lfData = new LForms.LFormsData({fhirVersion: 'R4', items: [{
        linkId: '/q1', dataType: 'ST', value: "green",  items: [{
          linkId: '/q2', dataType: 'ST',
          extension: [{
            "url": LForms.FHIR.R4.SDC.fhirExtCalculatedExp,
            "valueExpression": {
              "language": "text/fhirpath",
              "expression": "%qitem.type"
            }
          }]
        }]
      }]});
      lfData._expressionProcessor.runCalculations().then(() => {
        assert.equal(lfData.items[0].items[0].linkId, '/q2');
        assert.equal(lfData.items[0].items[0].value, 'string');
        done();
      });
    });
  });

  describe('_evaluateFHIRPath', function() {
    it('should use the FHIR model', function(done) {
      // Test by checking that QR.item.answer.value works to return a value (as
      // opposed to "valueString", which is what it would be without model information).
      var lfData = new LForms.LFormsData({fhirVersion: 'R4', items: [{
        linkId: '/q1', dataType: 'ST', value: "green"
      }, {
        linkId: '/q2', dataType: 'ST',
        extension: [{
          "url": LForms.FHIR.R4.SDC.fhirExtCalculatedExp,
          "valueExpression": {
            "language": "text/fhirpath",
            "expression": "%resource.item.where(linkId='/q1').answer.value"
          }
        }]
      }]});
      var exp = new LForms.FHIR.R4.SDC.ExpressionProcessor(lfData)
      exp.runCalculations().then(() => {
        assert.equal(lfData.items[1].value, lfData.items[0].value);
        done();
      });
    });
  });

  describe('_addToIDtoQRItemMap', function() {
    it('should handle repeating items with missing data', function() {
      var lfData = new LForms.LFormsData({fhirVersion: 'R4', items: [{linkId: '/g1', items:  [{
        linkId: '/g1/q1',
        questionCardinality: {"min": "1", "max": "*"},
        value: 1
      },
      {
        linkId: '/g1/q1',
        questionCardinality: {"min": "1", "max": "*"},
        // blank
      },
      {
        linkId: '/g1/q1',
        questionCardinality: {"min": "1", "max": "*"},
        value: 2
      }]}]});
      var qrItem = {linkId: '/g1', item: [{
        linkId: '/g1/q1',
        answer: [1, 2]
      }]}
      var lfItem = lfData.items[0];
      var exp = new LForms.FHIR.R4.SDC.ExpressionProcessor(lfData)
      var map = {};
      exp._addToIDtoQRItemMap(lfItem, qrItem, map);
      assert.deepEqual(map, {'/g1/1': qrItem, '/g1/q1/1/1': qrItem.item[0], '/g1/q1/1/3': qrItem.item[0]});
    });

    it('should handle items with data that are two levels down', function() {
      var lfData = new LForms.LFormsData({fhirVersion: 'R4', items: [{linkId: '/g1', items:  [{
        linkId: '/g1/g1A', items: [{
          linkId: '/g1/g1A/q1',
          questionCardinality: {"min": "1", "max": "*"},
          value: 1
        },
        {
          linkId: '/g1/g1A/q1',
          questionCardinality: {"min": "1", "max": "*"},
          // blank
        },
        {
          linkId: '/g1/g1A/q1',
          questionCardinality: {"min": "1", "max": "*"},
          value: 2
        }
      ]}]}]});
      var qrItem = {linkId: '/g1', item: [{
        linkId: '/g1/g1A', item: [{
          linkId: '/g1/g1A/q1',
          answer: [1, 2]
        }]
      }]};
      var lfItem = lfData.items[0];
      var exp = new LForms.FHIR.R4.SDC.ExpressionProcessor(lfData)
      var map = {};
      exp._addToIDtoQRItemMap(lfItem, qrItem, map);
      //console.log(Object.keys(map))
      assert.deepEqual(map, {'/g1/1': qrItem, '/g1/g1A/1/1': qrItem.item[0],
        '/g1/g1A/q1/1/1/1': qrItem.item[0].item[0], '/g1/g1A/q1/1/1/3': qrItem.item[0].item[0]});
    });

    it('should skip over blank LForms questions', function() {
      var lfData = new LForms.LFormsData({fhirVersion: 'R4', items: [{
        linkId: '/g1A', items: [{
          linkId: '/g1A/q1',
          questionCardinality: {"min": "1", "max": "1"},
        },
        {
          linkId: '/g1A/q2',
          questionCardinality: {"min": "1", "max": "1"},
          value: 2
        }
      ]}]});
      var qrItem = {
        linkId: '/g1A', item: [{
          linkId: '/g1A/q2',
          answer: [2]
        }]
      };
      var lfItem = lfData.items[0];
      var exp = new LForms.FHIR.R4.SDC.ExpressionProcessor(lfData)
      var map = {};
      exp._addToIDtoQRItemMap(lfItem, qrItem, map);
      assert.deepEqual(map, {'/g1A/1': qrItem, '/g1A/q2/1/1': qrItem.item[0]});
    });

    it('should handle two sibling sub-sections', function() {
      var lfData = new LForms.LFormsData({fhirVersion: 'R4', items: [{
        linkId: '/g1A', items: [{
          linkId: '/g1A/q1',
          questionCardinality: {"min": "1", "max": "1"}
        }]}, {
        linkId: '/g2A', items: [{  linkId: '/g2A/q2',
          questionCardinality: {"min": "1", "max": "1"},
          value: 2
        }]}
      ]});
      var qr = {item:[{
        linkId: '/g2A', item: [{
          linkId: '/g2A/q2',
          answer: [2]
        }]
      }]};
      var exp = new LForms.FHIR.R4.SDC.ExpressionProcessor(lfData);
      var map = {};
      exp._addToIDtoQRItemMap(lfData, qr, map);
      assert.deepEqual(map, {'/g2A/1': qr.item[0], '/g2A/q2/1/1': qr.item[0].item[0]});
    });


    it('should handle repeated answers from a list', function() {
      // Repeats on a list question are handled with just one item in LForms.
      var lfData = new LForms.LFormsData({fhirVersion: 'R4', items: [{
        linkId: '/g1A', items: [{
          linkId: '/g1A/q1',
          questionCardinality: {"min": "1", "max": "1"},
          answerCardinality: {"min": "0", "max": "*"},
          value: ['a', 'b']
        }]}
      ]});
      var qr = {item:[{
        linkId: '/g1A', item: [{
          linkId: '/g1A/q1',
          answer: ['a', 'b']
        }]
      }]};
      var exp = new LForms.FHIR.R4.SDC.ExpressionProcessor(lfData);
      var map = {};
      exp._addToIDtoQRItemMap(lfData, qr, map);
      assert.deepEqual(map, {'/g1A/1': qr.item[0], '/g1A/q1/1/1': qr.item[0].item[0]});
    });
  });

  describe('for editable calculated fields', function() {
    let testQ, testLFData, bmiItem, weightItem, heightItem;
    before(function(done) {
      var file = 'test/data/R4/weightHeightQuestionnaire.json';
      LForms.jQuery.get(file, function (parsedJson) {
        testQ = parsedJson;
        done();
      });
    });

    beforeEach(function() {
      let lformsDef = LForms.Util.convertFHIRQuestionnaireToLForms(
        testQ, 'R4');
      testLFData = new LForms.LFormsData(lformsDef);
      weightItem = testLFData.itemList[0];
      heightItem = testLFData.itemList[2];
      bmiItem = testLFData.itemList[3];
      bmiItem._readOnly = false; // make it editable
    });

    describe('when there is no saved data', function() {
      it('should update values if user has not edited the field', function() {
        return testLFData._expressionProcessor.runCalculations(true).then(()=>{
          assert.equal(bmiItem.value, undefined);
          weightItem.value = 70;
          heightItem.value = 80;
          return testLFData._expressionProcessor.runCalculations(false).then(()=>{
            assert.equal(bmiItem.value, 17.0);
          });
        });
      });

      it('should not update values if user has edited the field', function() {
        return testLFData._expressionProcessor.runCalculations(true).then(()=>{
          assert.equal(bmiItem.value, undefined);
          weightItem.value = 70;
          heightItem.value = 80;
          return testLFData._expressionProcessor.runCalculations(false);
        }).then(()=>{
          bmiItem.value = 20; // edited
          return testLFData._expressionProcessor.runCalculations(false);
        }).then(()=>{
          assert.equal(bmiItem.value, 20);
        });
      });
    });

    describe('when there is saved data', function() {
      beforeEach(function () {
        testLFData.hasSavedData = true;
        weightItem.value = 55;
        heightItem.value = 75;
      });

      it('should update values if the initial value matched the calculated value', ()=>{
        bmiItem.value = 15.2; // same as calculated value
        return testLFData._expressionProcessor.runCalculations(true).then(()=>{
          assert.equal(bmiItem.value, 15.2);
          weightItem.value = 65;
          return testLFData._expressionProcessor.runCalculations(false).then(()=>{
            assert.equal(bmiItem.value, '17.9');
          });
        });
      });

      it('should not update values if the initial value did not match the calculated', ()=>{
        bmiItem.value = 15.3; // edited
        return testLFData._expressionProcessor.runCalculations(true).then(()=>{
          assert.equal(bmiItem.value, 15.3);
          weightItem.value = 65;
          return testLFData._expressionProcessor.runCalculations(false).then(()=>{
            assert.equal(bmiItem.value, '15.3');
          });
        });
      });
    });
  });

  describe('_queryCache', function() {
    it('should be unique for each ExpressionProcessor', function() {
      var lfData = new LForms.LFormsData({fhirVersion: 'R4', items: []});
      var exp1 = new LForms.FHIR.R4.SDC.ExpressionProcessor(lfData);
      exp1._queryCache[1] = 2;
      var exp2 = new LForms.FHIR.R4.SDC.ExpressionProcessor(lfData);
      assert.equal(Object.keys(exp2._queryCache).length, 0);
      assert.equal(Object.keys(exp1._queryCache).length, 1);
    });
  });


  describe('Quantities from expressions', ()=>{
    // see https://jira.hl7.org/browse/FHIR-30581

    const questionnaire = {resourceType: 'Questionnaire',
      item: [{
        linkId: 'q1', type: 'quantity',
        extension: [{
          url: "data for expressions",
          valueQuantity: {
            value: 5, unit: "kg", code: "kg", system: "http://unitsofmeasure.org"
          }
        }, {
          url: "data for expressions",
          valueQuantity: {
            value: 5, unit: "mg", code: "mg", system: "http://unitsofmeasure.org"
          }
        }, {
          url: "data for expressions",
          valueQuantity: {
            value: 4, unit: "m", code: "m", system: "http://unitsofmeasure.org"
          }
        }, {
          "url": LForms.FHIR.R4.SDC.fhirExtCalculatedExp,
          "valueExpression": {
            "language": "text/fhirpath",
            "expression": "%questionnaire.item[0].extension[0].value"
          }
        }, {
          "url": LForms.FHIR.R4.SDC.fhirExtUrlUnitOption,
          "valueCoding": {
            display: "kilograms", code: "kg", system: "http://unitsofmeasure.org"
          }
        }, {
          "url": LForms.FHIR.R4.SDC.fhirExtUrlUnitOption,
          "valueCoding": {
            display: "g", code: "g", system: "http://unitsofmeasure.org"
          }
        }]
      }
    ]};


    it('should set the unit if a matching unit is found',  (done)=>{
      const form = LForms.Util.convertFHIRQuestionnaireToLForms(questionnaire, 'R4');
      const lfData = new LForms.LFormsData(form);
      const exp = lfData._expressionProcessor;
      exp.runCalculations().then(() => {
        try {
          const val = questionnaire.item[0].extension[0].valueQuantity;
          assert.equal(lfData.items[0].value, val.value);
          assert.equal(lfData.items[0].unit.code, val.code);
          assert.equal(lfData.items[0].unit.system, val.system);
          assert.equal(lfData.items[0].unit.name, val.unit);
          done();
        }
        catch(e) {done(e)}
      });
    });


    it('should set the unit if a commensurate unit is found',  (done)=>{
      // Change the expression to use the second valueQuantity
      const qCopy = JSON.parse(JSON.stringify(questionnaire));
      const valueExp = qCopy.item[0].extension[3].valueExpression;
      valueExp.expression = valueExp.expression.replace(/extension\[0\]/, 'extension[1]');

      const form = LForms.Util.convertFHIRQuestionnaireToLForms(qCopy, 'R4');
      const lfData = new LForms.LFormsData(form);
      const exp = lfData._expressionProcessor;
      exp.runCalculations().then(() => {
        try {
          const val = qCopy.item[0].extension[1].valueQuantity;
          const matchingUnit = qCopy.item[0].extension[4].valueCoding;
          assert.equal(lfData.items[0].value, val.value/1000000); // converted from mg to kg
          assert.equal(lfData.items[0].unit.code, matchingUnit.code);
          assert.equal(lfData.items[0].unit.system, matchingUnit.system);
          assert.equal(lfData.items[0].unit.name, matchingUnit.display);
          done();
        }
        catch(e) {done(e)}
      });
    });

    it('should report an error and not fill in the value if a commensurate unit is not found',  (done)=>{
      // This is probably an error, either in the coding of the data the
      // expression found, or in the design of the Questionnaire.  It should
      // probably not be allowed even if the unit-open extension is specified.
      // Change the expression to use the third valueQuantity
      const qCopy = JSON.parse(JSON.stringify(questionnaire));
      const valueExp = qCopy.item[0].extension[3].valueExpression;
      valueExp.expression = valueExp.expression.replace(/extension\[0\]/, 'extension[2]');

      const form = LForms.Util.convertFHIRQuestionnaireToLForms(qCopy, 'R4');
      const lfData = new LForms.LFormsData(form);
      const exp = lfData._expressionProcessor;
      const testItem = lfData.items[0];
      assert(!testItem.messages);
      exp.runCalculations().then(() => {
        try {
          assert.equal(testItem.value, undefined);
          assert.equal(testItem.unit, undefined);
          assert(testItem.messages);
          done();
        }
        catch(e) {done(e)}
      });
    });


    it('should not report an error for a non-matching unit if unitOpen is set', (done)=>{
      const qCopy = JSON.parse(JSON.stringify(questionnaire));
      const valueExp = qCopy.item[0].extension[3].valueExpression;
      valueExp.expression = valueExp.expression.replace(/extension\[0\]/, 'extension[2]');
      qCopy.item[0].extension.push({
        "url": "http://hl7.org/fhir/uv/sdc/StructureDefinition/sdc-questionnaire-unitOpen",
        "valueCode": "optionsOrType"
      });
      qCopy.item[0].extension.push({
        "url": "http://hl7.org/fhir/uv/sdc/StructureDefinition/sdc-questionnaire-unitSupplementalSystem",
        "valueCanonical": "http://unitsofmeasure.org"
      });

      const form = LForms.Util.convertFHIRQuestionnaireToLForms(qCopy, 'R4');
      const lfData = new LForms.LFormsData(form);
      const exp = lfData._expressionProcessor;
      const testItem = lfData.items[0];
      assert(!testItem.messages);
      exp.runCalculations().then(() => {
        try {
          const val = qCopy.item[0].extension[2].valueQuantity;
          assert.equal(lfData.items[0].value, val.value);
          assert.equal(lfData.items[0].unit.code, val.code);
          assert.equal(lfData.items[0].unit.system, val.system);
          assert.equal(lfData.items[0].unit.name, val.unit);
          assert(!testItem.messages);
          done();
        }
        catch(e) {done(e)}
      });
    });

    it('should report an error for a non-matching system if unitOpen=optionsOrType', (done)=>{
      const qCopy = JSON.parse(JSON.stringify(questionnaire));
      const valueExp = qCopy.item[0].extension[3].valueExpression;
      valueExp.expression = valueExp.expression.replace(/extension\[0\]/, 'extension[2]');
      qCopy.item[0].extension.push({
        "url": "http://hl7.org/fhir/uv/sdc/StructureDefinition/sdc-questionnaire-unitOpen",
        "valueCode": "optionsOrType"
      });
      qCopy.item[0].extension.push({
        "url": "http://hl7.org/fhir/uv/sdc/StructureDefinition/sdc-questionnaire-unitSupplementalSystem",
        "valueCanonical": "http://example.com"
      });

      const form = LForms.Util.convertFHIRQuestionnaireToLForms(qCopy, 'R4');
      const lfData = new LForms.LFormsData(form);
      const exp = lfData._expressionProcessor;
      const testItem = lfData.items[0];
      assert(!testItem.messages);
      exp.runCalculations().then(() => {
        try {
          assert.equal(testItem.value, undefined);
          assert.equal(testItem.unit, undefined);
          assert(testItem.messages);
          done();
        }
        catch(e) {done(e)}
      });
    });
  });

  describe('application/x-fhir-query', function() {
    afterEach(() => {
      restoreOriginalFetch();
    })
    it('should be supported', function(done) {
      mockFetchResults([[
        /https:\/\/clinicaltables\.nlm\.nih\.gov\/fhir\/R4\/CodeSystem\/\$lookup\?system=https:\/\/clinicaltables\.nlm\.nih\.gov\/fhir\/CodeSystem\/rxterms&code=AR&property=STRENGTHS_AND_FORMS&_format=json/,
        {
          "resourceType": "Parameters",
          "parameter": [
            {
              "name": "name",
              "valueString": "rxterms/ctss"
            },
            {
              "name": "display",
              "valueString": "AXID AR (Oral Pill)"
            },
            {
              "name": "property",
              "part": [
                {
                  "name": "code",
                  "valueCode": "STRENGTHS_AND_FORMS"
                },
                {
                  "name": "value",
                  "valueCoding": {
                    "code": "211821",
                    "display": "75 mg Tab"
                  }
                }
              ]
            }
          ]
        }
      ]]);

      const lfData = new LForms.LFormsData({
        fhirVersion: 'R4',
        extension: [{
          "url" : LForms.FHIR.R4.SDC.fhirExtVariable,
          "valueExpression" : {
            "name": "strengthFormLookup",
            "language": "application/x-fhir-query",
            "expression": "https://clinicaltables.nlm.nih.gov/fhir/R4/CodeSystem/$lookup?system=https://clinicaltables.nlm.nih.gov/fhir/CodeSystem/rxterms&code={{%resource.item.where(linkId='/q1').answer.value}}&property=STRENGTHS_AND_FORMS"
          }
        }],
        items: [{
          linkId: '/q1', dataType: 'ST', value: "AR"
        }, {
          linkId: '/q2', dataType: 'CODING',
          answers: [
            {
              "code": "211821",
              "display": "75 mg Tab"
            }
          ],
          extension: [{
            "url" : LForms.FHIR.R4.SDC.fhirExtCalculatedExp,
            "valueExpression" : {
              "language": "text/fhirpath",
              "expression": "%strengthFormLookup.parameter.where(name='property' and part.where(name='code' and value='STRENGTHS_AND_FORMS').exists()).part.where(name='value').value"
            }
          }]
        }]
      });

      const exp = new LForms.FHIR.R4.SDC.ExpressionProcessor(lfData);
      exp.runCalculations().then(() => {
        assert.deepStrictEqual(lfData.items[1].value, {
          "code": "211821",
          "display": "75 mg Tab"
        });
        done();
      });
    });
  });

  describe('asynchronous expression in text/fhirpath', function() {
    afterEach(() => {
      restoreOriginalFetch();
    })
    it('should be supported', function(done) {
      mockFetchResults([
        [/ValueSet\?url=http%3A%2F%2Fhl7\.org%2Ffhir%2FValueSet%2Fobservation-vitalsignresult/, {
          "resourceType": "Bundle",
          "entry": [
            {
              "resource": {
                "resourceType": "ValueSet",
                "compose": {
                  "include": [
                    {
                      "system": "http://loinc.org",
                    }
                  ]
                }
              }
            }
          ]
        }],
        [/code=29463-7&system=http%3A%2F%2Floinc\.org/, {
          "resourceType": "Parameters",
          "parameter": [
            {
              "name": "result",
              "valueBoolean": true
            }
          ]
        }]
      ]);

      const lfData = new LForms.LFormsData({
        fhirVersion: 'R4',
        extension: [{
          "url": "http://hl7.org/fhir/StructureDefinition/preferredTerminologyServer",
          "valueUrl": "https://clinicaltables.nlm.nih.gov/fhir/R4"
        }],
        items: [{
          linkId: '/q1', dataType: 'ST',
          // TODO: I don't know why the LForms.LFormsData constructor doesn't initialize terminologyServer from "extensions"
          terminologyServer: 'https://lforms-fhir.nlm.nih.gov/baseR4',
          extension: [
            // {
            //   "url": "http://hl7.org/fhir/uv/sdc/StructureDefinition/sdc-questionnaire-preferredTerminologyServer",
            //   "valueUrl": "'https://lforms-fhir.nlm.nih.gov/baseR4"
            // },
            {
              "url" : LForms.FHIR.R4.SDC.fhirExtVariable,
              "valueExpression" : {
                "name": "someBool",
                "language": "text/fhirpath",
                "expression": "'29463-7'.memberOf('http://hl7.org/fhir/ValueSet/observation-vitalsignresult')"
              }
            }, {
            "url" : LForms.FHIR.R4.SDC.fhirExtCalculatedExp,
            "valueExpression" : {
              "language": "text/fhirpath",
              "expression": "iif(%someBool, 'valTrue', 'valFalse')"
            }
          }]
        }]
      });

      const exp = new LForms.FHIR.R4.SDC.ExpressionProcessor(lfData);
      exp.runCalculations().then(() => {
        assert.equal(lfData.items[0].value, 'valTrue');
        done();
      });
    });
  });


  ['R4', 'R5'].forEach(modelName => {
    describe(`weight() for ${modelName} questionnaire`, function() {
      let testQ, testCS1, testCS2, testCS1_lookup, testCS2_lookup;

      describe('with contained ValueSet', function () {
        before(function(done) {
          const filename = `test/data/${modelName}/calc-weight/q-with-contained-valueset.json`;
          LForms.jQuery.get(filename, function (parsedJson) {
            testQ = parsedJson;
            done();
          }).fail(function(e) {
            console.error(e);
          });
        });

        it('should work correctly', function() {
          let lformsDef = LForms.Util.convertFHIRQuestionnaireToLForms(
            testQ, modelName);
          const testLFData = new LForms.LFormsData(lformsDef);
          testLFData.itemList[2].value = {
            "code": "some-code-1",
            "system": "some-system-1"
          };
          testLFData.itemList[3].value = {
            "code": "some-code-2",
            "system": "some-system-2"
          };
          assert.equal(testLFData.itemList[4].value, undefined);
          return testLFData._expressionProcessor.runCalculations(true).then(()=>{
            assert.equal(testLFData.itemList[4].value, 21);
          });
        });
      });

      describe('with a CodeSystem retrieved from the terminology server', function () {
        before(function (done) {
          LForms.jQuery.when(
            LForms.jQuery.get(`test/data/${modelName}/calc-weight/q-with-a-value-set-from-the-terminology-server.json`),
            LForms.jQuery.get(`test/data/${modelName}/calc-weight/some-code-system-1.json`),
            LForms.jQuery.get(`test/data/${modelName}/calc-weight/some-code-system-2.json`),
            ...(modelName === 'R5' ? [
              LForms.jQuery.get(`test/data/${modelName}/calc-weight/some-code-system-1-lookup.json`),
              LForms.jQuery.get(`test/data/${modelName}/calc-weight/some-code-system-2-lookup.json`)
            ] : [])
          ).fail(function (e) {
            console.error(e);
          }).done(function (...r) {
            [testQ, testCS1, testCS2, testCS1_lookup, testCS2_lookup] = r.map(i => i?.[0]);
            done();
          });
        });

        it('should work correctly', function () {
          mockFetchResults([
            ['CodeSystem?url=some-system-1', testCS1],
            ['CodeSystem?url=some-system-2', testCS2],
            ['CodeSystem/$lookup?code=some-code-1&system=some-system-1&property=itemWeight', testCS1_lookup],
            ['CodeSystem/$lookup?code=some-code-2&system=some-system-2&property=itemWeight', testCS2_lookup]
          ]);
          let lformsDef = LForms.Util.convertFHIRQuestionnaireToLForms(
            testQ, modelName);
          const testLFData = new LForms.LFormsData(lformsDef);
          testLFData.itemList[2].value = {
            "code": "some-code-1",
            "system": "some-system-1"
          };
          testLFData.itemList[3].value = {
            "code": "some-code-2",
            "system": "some-system-2"
          };
          assert.equal(testLFData.itemList[4].value, undefined);
          return testLFData._expressionProcessor.runCalculations(true).then(() => {
            assert.equal(testLFData.itemList[4].value, 21);
          });
        });
      });

      if (modelName === 'R4') {
        describe('phq-9 with weight function', function () {
          before(function(done) {
            const filename = `test/data/R4/calc-weight/phq9-with-the-weight-function.json`;
            LForms.jQuery.get(filename, function (parsedJson) {
              testQ = parsedJson;
              done();
            }).fail(function(e) {
              console.error(e);
            });
          });

          it('should work correctly', function() {
            let lformsDef = LForms.Util.convertFHIRQuestionnaireToLForms(
              testQ, modelName);
            const testLFData = new LForms.LFormsData(lformsDef);
            testLFData.itemList.forEach(item => {
              if ((item.answers || item.answerValueSet) && item.linkId !== '/69722-7') {
                item.value = {
                  code: 'LA6569-3',
                  system: 'http://loinc.org'
                };
              }
            });
            assert.equal(testLFData.itemList[9].value, undefined);
            return testLFData._expressionProcessor.runCalculations(true).then(()=>{
              assert.equal(testLFData.itemList[9].value, 9);
            });
          });
        });

        describe('Apgar with itemWeight variable referencing itemWeight URL in %questionnaire', function () {
          // Regression test: when a Questionnaire uses itemWeight extensions on answerOptions
          // and variable expressions reference them via %questionnaire...extension.where(url='...itemWeight'),
          // the re-exported %questionnaire must preserve the original itemWeight URL so the
          // calculation works correctly after import.
          let apgarTestQ;
          before(function(done) {
            LForms.jQuery.get('test/data/R4/apgar-with-itemWeight-variable.json', function (parsedJson) {
              apgarTestQ = parsedJson;
              done();
            }).fail(function(e) {
              console.error(e);
              done(e);
            });
          });

          it('should calculate the total score using itemWeight variable expressions', function() {
            let lformsDef = LForms.Util.convertFHIRQuestionnaireToLForms(apgarTestQ, modelName);
            const testLFData = new LForms.LFormsData(lformsDef);
            // Set score=2 (highest) for all 5 Apgar items → expected total = 10
            const apgarLinkIds = ['32406-1', '32407-9', '32409-5', '32408-7', '32410-3'];
            const scoreAnswers = {
              '32406-1': 'LA6724-4',
              '32407-9': 'LA6718-6',
              '32409-5': 'LA6721-0',
              '32408-7': 'LA6715-2',
              '32410-3': 'LA6727-7'
            };
            testLFData.itemList.forEach(item => {
              if (apgarLinkIds.includes(item.linkId)) {
                item.value = {
                  code: scoreAnswers[item.linkId],
                  system: 'http://loinc.org'
                };
              }
            });
            const totalScoreItem = testLFData.itemList.find(item => item.linkId === '9272-6');
            assert.ok(totalScoreItem, 'Total score item should exist');
            assert.equal(totalScoreItem.value, undefined);
            return testLFData._expressionProcessor.runCalculations(true).then(() => {
              // 5 items × score 2 = 10
              assert.equal(totalScoreItem.value, 10);
            });
          });

          it('should not calculate total score when not all items are answered', function() {
            let lformsDef = LForms.Util.convertFHIRQuestionnaireToLForms(apgarTestQ, modelName);
            const testLFData = new LForms.LFormsData(lformsDef);
            // Only answer 3 of 5 items — total should be empty (iif guard)
            testLFData.itemList.find(i => i.linkId === '32406-1').value = {code: 'LA6723-6', system: 'http://loinc.org'}; // score 1
            testLFData.itemList.find(i => i.linkId === '32407-9').value = {code: 'LA6717-8', system: 'http://loinc.org'}; // score 1
            testLFData.itemList.find(i => i.linkId === '32409-5').value = {code: 'LA6720-2', system: 'http://loinc.org'}; // score 1
            const totalScoreItem = testLFData.itemList.find(item => item.linkId === '9272-6');
            return testLFData._expressionProcessor.runCalculations(true).then(() => {
              // Not all answered → iif returns {} → value should be undefined/empty
              assert.ok(totalScoreItem.value === undefined);
            });
          });
        });
      }

    });
  });

});
