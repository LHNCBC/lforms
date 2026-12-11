import { TestBed } from '@angular/core/testing';

import { CommonUtilsService, DisplayControl } from './common-utils.service';
import CommonUtils from './lforms/lhc-common-utils.js';

describe('CommonUtilsService', () => {
  let service: CommonUtilsService;

  beforeEach(() => {
    TestBed.configureTestingModule({});
    service = TestBed.inject(CommonUtilsService);
  });

  it('should be created', () => {
    expect(service).toBeTruthy();
  });

  describe('hasUnsupportedModifierExtensions', () => {
    const url = 'http://hl7.org/fhir/uv/sdc/StructureDefinition/sdc-rendering-criticalExtension';
    const supportedCanonical = 'http://hl7.org/fhir/StructureDefinition/questionnaire-hidden';

    ['', '|1.0', '#fragment', '|1.0#fragment'].forEach(suffix => {
      it(`should accept a supported canonical with suffix "${suffix}"`, () => {
        expect(CommonUtils.hasUnsupportedModifierExtensions([
          {url, valueCanonical: supportedCanonical + suffix}
        ])).toBeFalse();
      });

      it(`should reject an unsupported canonical with suffix "${suffix}"`, () => {
        expect(CommonUtils.hasUnsupportedModifierExtensions([
          {url, valueCanonical: 'http://example.org/unsupported' + suffix}
        ])).toBeTrue();
      });
    });

    it('should reject missing or empty canonical URLs', () => {
      [undefined, '', '#fragment', '|1.0#fragment'].forEach(valueCanonical => {
        expect(CommonUtils.hasUnsupportedModifierExtensions([{url, valueCanonical}])).toBeTrue();
      });
    });

    it('should reject other modifiers and accept missing or empty modifier arrays', () => {
      expect(CommonUtils.hasUnsupportedModifierExtensions([
        {url: 'http://example.org/modifier', valueCanonical: supportedCanonical + '#fragment'}
      ])).toBeTrue();
      expect(CommonUtils.hasUnsupportedModifierExtensions(undefined)).toBeFalse();
      expect(CommonUtils.hasUnsupportedModifierExtensions([])).toBeFalse();
    });
  });

  describe('hasUnsupportedCriticalItemControls', () => {
    const url = 'http://hl7.org/fhir/StructureDefinition/questionnaire-itemControl';
    const criticalUrl = 'http://hl7.org/fhir/uv/sdc/StructureDefinition/sdc-rendering-criticalExtension';
    const control = (...codes: string[]) => ({
      url,
      valueCodeableConcept: {coding: codes.map(code => ({code}))}
    });
    const questionnaire = (extension: object[], suffix = '') => ({
      modifierExtension: [{url: criticalUrl, valueCanonical: url + suffix}],
      item: [
        {extension: [control('list')]},
        {item: [{extension}]}
      ]
    });

    it('should reject unsupported codings even when another coding is supported', () => {
      for (const codes of [['check-box', 'slider'], ['slider', 'check-box']]) {
        expect(CommonUtils.hasUnsupportedCriticalItemControls(
          questionnaire([control(...codes)])
        )).toBeTrue();
      }
    });

    it('should scan beyond item extensions, including contained resources and nested extensions', () => {
      const q = questionnaire([control('help')]);
      for (const extra of [
        {extension: [control('slider')]},
        {contained: [{item: [{extension: [control('slider')]}]}]},
        {extension: [{url: 'http://example.org/container', extension: [control('slider')]}]},
        {item: [{answerOption: [{extension: [control('slider')]}]}]}
      ]) {
        expect(CommonUtils.hasUnsupportedCriticalItemControls({...q, ...extra})).toBeTrue();
      }
    });

    it('should reject missing and empty control codes', () => {
      for (const extension of [
        {url}, {url, valueCodeableConcept: {}}, control(),
        {url, valueCodeableConcept: {coding: [{}]}}
      ]) {
        expect(CommonUtils.hasUnsupportedCriticalItemControls(
          questionnaire([extension])
        )).toBeTrue();
      }
    });

    it('should honor version and fragment suffixes on the critical canonical', () => {
      for (const suffix of ['', '|1.0', '#fragment', '|1.0#fragment']) {
        expect(CommonUtils.hasUnsupportedCriticalItemControls(
          questionnaire([control('slider')], suffix)
        )).toBeTrue();
      }
    });

    it('should accept supported controls, default layouts, legacy aliases, and no occurrences', () => {
      expect(CommonUtils.hasUnsupportedCriticalItemControls(questionnaire([
        control('gtable', 'table', 'tab-container'),
        control('drop-down', 'autocomplete', 'radio-button', 'check-box'),
        control('help', 'legal', 'unit'),
        control('list', 'inline', 'text-box'),
        control('Lookup', 'Combo-box', 'Checkbox', 'Radio', 'Table', 'Matrix')
      ]))).toBeFalse();
      expect(CommonUtils.hasUnsupportedCriticalItemControls({
        ...questionnaire([]), item: []
      })).toBeFalse();
    });
  });

  it('should be able to compare two answers', () => {
    const completeAnswerWithSystem =  {
      "code": "c1",
      "text": "Answer X",
      "_displayText": "Answer X",
      "system": "loinc",
      "score": 1
    },
    completeAnswerWithoutSystem =  {
      "code": "c1",
      "text": "Answer X",
      "_displayText": "Answer X",
      "score": 1
    },
    a = {
      "code": "c1",
    },
    b = {
      "text": "Answer X",
    },
    c = {
      "code": "c1",
      "text": "Answer X",
      "_displayText": "Answer X"
    },
    d = {
      "code": "c1",
      "text": "Answer X",
      "_displayText": "Answer X",
      "system": "loinc"
    },
    e = {
      "code": "c1",
      "text": "Answer X",
      "_displayText": "Answer X",
      "system": "diff system"
    };


    const itemWithAnswerCodeSystem = {"answerCodeSystem": "loinc"};

    // a code
    expect(service.areTwoAnswersSame(a, completeAnswerWithSystem, {})).toBeFalsy();
    expect(service.areTwoAnswersSame(a, completeAnswerWithSystem, itemWithAnswerCodeSystem)).toBeFalsy();
    expect(service.areTwoAnswersSame(a, completeAnswerWithoutSystem, {})).toBeTruthy();
    expect(service.areTwoAnswersSame(a, completeAnswerWithoutSystem, itemWithAnswerCodeSystem)).toBeTruthy();

    // a text
    expect(service.areTwoAnswersSame(b, completeAnswerWithSystem, {})).toBeFalsy();
    expect(service.areTwoAnswersSame(b, completeAnswerWithSystem, itemWithAnswerCodeSystem)).toBeFalsy();
    expect(service.areTwoAnswersSame(b, completeAnswerWithoutSystem, {})).toBeTruthy();
    expect(service.areTwoAnswersSame(b, completeAnswerWithoutSystem, itemWithAnswerCodeSystem)).toBeTruthy();


    // multiple attributes without system
    expect(service.areTwoAnswersSame(c, completeAnswerWithSystem, {})).toBeFalsy();
    expect(service.areTwoAnswersSame(c, completeAnswerWithSystem, itemWithAnswerCodeSystem)).toBeFalsy();
    expect(service.areTwoAnswersSame(c, completeAnswerWithoutSystem, {})).toBeTruthy();
    expect(service.areTwoAnswersSame(c, completeAnswerWithoutSystem, itemWithAnswerCodeSystem)).toBeTruthy();

    // multiple attributes with system
    expect(service.areTwoAnswersSame(d, completeAnswerWithSystem, {})).toBeTruthy();
    expect(service.areTwoAnswersSame(d, completeAnswerWithSystem, itemWithAnswerCodeSystem)).toBeTruthy();
    expect(service.areTwoAnswersSame(d, completeAnswerWithoutSystem, {})).toBeFalsy();
    expect(service.areTwoAnswersSame(d, completeAnswerWithoutSystem, itemWithAnswerCodeSystem)).toBeTruthy();

    // multiple attributes with different systems
    expect(service.areTwoAnswersSame(e, completeAnswerWithSystem, {})).toBeFalsy();
    expect(service.areTwoAnswersSame(e, completeAnswerWithSystem, itemWithAnswerCodeSystem)).toBeFalsy();
    expect(service.areTwoAnswersSame(e, completeAnswerWithoutSystem, {})).toBeFalsy();
    expect(service.areTwoAnswersSame(e, completeAnswerWithoutSystem, itemWithAnswerCodeSystem)).toBeFalsy();

  })

  it('should keep one column vertical, honor other explicit orientations, and default positive columns to vertical', () => {
    expect(service.getDisplayControlIsVertical({
      answerLayout: {
        columns: '1'
      }
    })).toBeTrue();

    expect(service.getDisplayControlIsVertical({
      answerLayout: {
        columns: 1
      }
    })).toBeTrue();

    expect(service.getDisplayControlIsVertical({
      answerLayout: {
        columns: '0'
      }
    })).toBeFalse();

    expect(service.getDisplayControlIsVertical({
      answerLayout: {
        columns: 0
      }
    })).toBeFalse();

    expect(service.getDisplayControlIsVertical({
      answerLayout: {
        columns: '3'
      }
    })).toBeTrue();

    expect(service.getDisplayControlIsVertical({
      answerLayout: {
        columns: '3',
        orientation: 'vertical'
      }
    })).toBeTrue();

    expect(service.getDisplayControlIsVertical({
      answerLayout: {
        columns: '3',
        orientation: 'horizontal'
      }
    })).toBeFalse();

    expect(service.getDisplayControlIsVertical({
      answerLayout: {
        columns: '1',
        orientation: 'horizontal'
      }
    })).toBeTrue();

    expect(service.getDisplayControlIsVertical({
      answerLayout: {
        columns: 1,
        orientation: 'horizontal'
      }
    })).toBeTrue();
  });

  it('should detect grid layout for answer layout columns greater than one', () => {
    const displayControl = {
      answerLayout: {
        columns: '3'
      }
    };

    expect(service.getDisplayControlIsGrid(displayControl)).toBeTrue();
    expect(service.getDisplayControlColumnCount(displayControl)).toBe(3);
  });

  it('should not reserve more columns than there are answers', () => {
    const displayControl = {
      answerLayout: {
        columns: '10'
      }
    };

    expect(service.getDisplayControlEffectiveColumnCount(displayControl, 5)).toBe(5);
    expect(service.getDisplayControlEffectiveColumnCount(displayControl, 12)).toBe(10);
  });

});
