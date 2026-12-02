// Tests for the HL7 generation library
describe('HL7 library', function() {
  "use strict";
  describe('_itemToHL7v2', function() {
    it('should use LOINC as the default code system', function() {
      var formInfo = {obxIndex: 1};
      var itemData = {'question': 'Country', 'questionCode': 'X1234-5',
        'value': {'text': 'United States', 'code': 'USA'}, 'dataType': 'CODING', 'answerConstraint':'optionsOrString',
        '_obx4': ''};
      var out = LForms.HL7._itemToHL7v2(itemData, formInfo);
      assert.equal(out.trim(),
          'OBX|1|CWE|'+itemData.questionCode+'^'+itemData.question+
          '^LN||'+itemData.value.code+'^'+itemData.value.text+'^|');
    });


    it('should use answer.system when provided', function() {
      var formInfo = {obxIndex: 1};
      var itemData = {'question': 'Country', 'questionCode': 'X1234-5',
        'answerCodeSystem': 'BB',
        'value': {'text': 'United States', 'code': 'USA', 'system': 'AA'}, 'dataType': 'CODING', 'answerConstraint':'optionsOrString',
        '_obx4': ''};
      var out = LForms.HL7._itemToHL7v2(itemData, formInfo);
      assert.equal(out.trim(),
          'OBX|1|CWE|'+itemData.questionCode+'^'+itemData.question+
          '^LN||'+itemData.value.code+'^'+itemData.value.text+'^AA|');
    });


    it('should put uncoded CWE answers into OBX5.9', function() {
      var formInfo = {obxIndex: 1};
      var itemData = {'question': 'Country', 'questionCode': 'X1234-5',
        'answerCodeSystem': 'BB',
        'value': {'text': 'United States', "system": "AA"}, 'dataType': 'CODING', 'answerConstraint':'optionsOrString',
        '_obx4': ''};
      var out = LForms.HL7._itemToHL7v2(itemData, formInfo);
      assert.equal(out.trim(),
          'OBX|1|CWE|'+itemData.questionCode+'^'+itemData.question+
          '^LN||^^^^^^^^'+itemData.value.text+'|');
      // Try a multi-answer field
      var formInfo = {obxIndex: 1};
      var itemData = {'question': 'Country', 'questionCode': 'X1234-5',
        'answerCodeSystem': 'BB',
        'value': [{'text': 'Canada'}, {'text': 'United States', 'code': 'USA', 'system': 'AA'}],
        'dataType': 'CODING', 'answerConstraint':'optionsOrString', '_obx4': ''};
      var out = LForms.HL7._itemToHL7v2(itemData, formInfo);
      assert.equal(out.trim(),
          'OBX|1|CWE|'+itemData.questionCode+'^'+itemData.question+
          "^LN|a|^^^^^^^^Canada|\r"+
          'OBX|1|CWE|'+itemData.questionCode+'^'+itemData.question+
          '^LN|b|USA^United States^AA|');
    });


    it('should put multiple answers into separate OBX records', function() {
      // This is nearly the same test as above, but conceptually the tests
      // should be distinct.
      var formInfo = {obxIndex: 1};
      var itemData = {'question': 'Country', 'questionCode': 'X1234-5',
        'answerCodeSystem': 'BB',
        'value': [{'text': 'Canada', 'code': 'CA', 'system': 'AA'}, {'text': 'United States', 'code': 'USA', 'system': 'AA'}],
        'dataType': 'CODING', 'answerConstraint':'optionsOrString', '_obx4': '2'};
      var out = LForms.HL7._itemToHL7v2(itemData, formInfo);
      assert.equal(out.trim(),
          'OBX|1|CWE|'+itemData.questionCode+'^'+itemData.question+
          "^LN|2.a|CA^Canada^AA|\r"+
          'OBX|1|CWE|'+itemData.questionCode+'^'+itemData.question+
          "^LN|2.b|USA^United States^AA|");

    });


    it('should escape delimiter characters in text values', function() {
      var formInfo = {obxIndex: 1};
      var itemData = {'question': 'Notes | comments', 'questionCode': 'X1234-5',
        'value': 'BP 120/80 | sitting & calm ~ C:\\notes ^ ok', 'dataType': 'ST', '_obx4': ''};
      var out = LForms.HL7._itemToHL7v2(itemData, formInfo);
      assert.equal(out.trim(),
          'OBX|1|ST|X1234-5^Notes \\F\\ comments^LN||'+
          'BP 120/80 \\F\\ sitting \\T\\ calm \\R\\ C:\\E\\notes \\S\\ ok|');
    });


    it('should escape line breaks in text values', function() {
      var formInfo = {obxIndex: 1};
      var itemData = {'question': 'Notes', 'questionCode': 'X1234-5',
        'value': 'line 1\r\nline 2\nline 3', 'dataType': 'TX', '_obx4': ''};
      var out = LForms.HL7._itemToHL7v2(itemData, formInfo);
      assert.equal(out.trim(),
          'OBX|1|TX|X1234-5^Notes^LN||line 1\\X0D\\\\X0A\\line 2\\X0A\\line 3|');
    });


    it('should build escape sequences from the configured delimiters', function() {
      var hl7 = LForms.HL7;
      var origDelimiters = hl7.delimiters;
      hl7.delimiters = Object.assign({}, origDelimiters,
        {component: '#', escape: '!'});
      try {
        assert.equal(hl7._escape('a#b^c!d|e'), 'a!S!b^c!E!d!F!e');
      }
      finally {
        hl7.delimiters = origDelimiters;
      }
    });


    it('should escape sub-IDs with a custom field separator', function() {
      var hl7 = LForms.HL7;
      var origDelimiters = hl7.delimiters;
      hl7.delimiters = Object.assign({}, origDelimiters, {field: '.'});
      try {
        var itemData = {question: 'Notes', questionCode: 'X1234-5',
          value: 'answer', dataType: 'ST', _obx4: '1.1'};
        var out = hl7._itemToHL7v2(itemData, {obxIndex: 1});
        assert.equal(out.trim(), 'OBX.1.ST.X1234-5^Notes^LN.1\\F\\1.answer.');
        assert.equal(out.split('.')[5], 'answer');

        delete itemData._obx4;
        out = hl7._itemToHL7v2(itemData, {obxIndex: 1});
        assert.equal(out.split('.')[4], '');
        assert.equal(out.split('.')[5], 'answer');
      }
      finally {
        hl7.delimiters = origDelimiters;
      }
    });


    it('should escape completed sub-IDs for multiple answers', function() {
      var hl7 = LForms.HL7;
      var origDelimiters = hl7.delimiters;
      hl7.delimiters = Object.assign({}, origDelimiters, {field: '.'});
      try {
        var itemData = {question: 'Notes', questionCode: 'X1234-5',
          value: ['first', 'second'], dataType: 'ST', _obx4: '1.1'};
        var out = hl7._itemToHL7v2(itemData, {obxIndex: 1});
        assert.equal(out.trim(),
          'OBX.1.ST.X1234-5^Notes^LN.1\\F\\1\\F\\a.first.\r' +
          'OBX.1.ST.X1234-5^Notes^LN.1\\F\\1\\F\\b.second.');
        var segments = out.trim().split('\r');
        assert.equal(segments[0].split('.')[5], 'first');
        assert.equal(segments[1].split('.')[5], 'second');
      }
      finally {
        hl7.delimiters = origDelimiters;
      }
    });


    it('should keep the component separator in NR values', function() {
      var formInfo = {obxIndex: 1};
      var itemData = {'question': 'Range', 'questionCode': 'X1234-5',
        'value': '1^5', 'dataType': 'NR', '_obx4': ''};
      var out = LForms.HL7._itemToHL7v2(itemData, formInfo);
      assert.equal(out.trim(), 'OBX|1|NR|X1234-5^Range^LN||1^5|');
    });


    it('should escape delimiter characters in answer text', function() {
      var formInfo = {obxIndex: 1};
      var itemData = {'question': 'Symptoms', 'questionCode': 'X1234-5',
        'value': [{'text': 'Pain & swelling'}, {'text': 'Fever ^ chills', 'code': 'A1'}],
        'dataType': 'CODING', 'answerConstraint':'optionsOrString', '_obx4': ''};
      var out = LForms.HL7._itemToHL7v2(itemData, formInfo);
      assert.equal(out.trim(),
          "OBX|1|CWE|X1234-5^Symptoms^LN|a|^^^^^^^^Pain \\T\\ swelling|\r"+
          "OBX|1|CWE|X1234-5^Symptoms^LN|b|A1^Fever \\S\\ chills^|");
    });
  });

});
