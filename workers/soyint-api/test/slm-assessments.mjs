import assert from 'node:assert/strict';
import test from 'node:test';
import { grade, publicQuestions, questionsFor } from '../src/slm-assessments.js';
import { finalExamSampleSize } from '../src/slm-final-exams.js';
import { WRITING_ASSETS } from '../src/writing-assets.generated.js';

function words(count){const available=Object.keys(WRITING_ASSETS),meaning=(value)=>[{value,verification_status:'founder_approved'}];return Array.from({length:count},(_,i)=>({word_id:`W${i}`,hanzi:available[i],pinyin:i<2?'tong2':`word${i}`,meaning_en:meaning(`meaning ${i}`),meaning_ru:meaning(`значение ${i}`),meaning_tg:meaning(`маъно ${i}`)}));}

test('SLM assessment generator covers nine, ten, and eleven words, randomizes options, and omits answer keys',()=>{
  for(const count of [9,10,11]){
    const source=words(count),questions=questionsFor(source,'en');assert.ok(questions);
    for(const name of ['hanzi_translation','pinyin_hanzi','independent_writing'])assert.equal(questions[name].length,count);
    const pinyinByWord=new Map(source.map(row=>[row.word_id,row.pinyin]));
    for(const q of questions.pinyin_hanzi){assert.equal(new Set(q.options).size,4);assert.ok(q.options.every((option,index)=>index===q.answer||source.find(word=>word.hanzi===option).pinyin!==pinyinByWord.get(q.word_id)));}
    for(const q of questions.hanzi_translation)assert.equal(new Set(q.options).size,4);
    assert.ok(new Set(questions.hanzi_translation.map(q=>q.answer)).size>1);
    const rerolled=questionsFor(source,'en');assert.notDeepEqual(rerolled.independent_writing.map(q=>q.word_id),questions.independent_writing.map(q=>q.word_id));
    const exposed=publicQuestions(questions);assert.equal(JSON.stringify(exposed).includes('"answer"'),false);assert.equal(JSON.stringify(exposed).includes('"hanzi"'),false);
    const incomplete=grade(questions,{hanzi_translation:{},pinyin_hanzi:{},independent_writing:{}});
    assert.equal(incomplete.total,count);assert.equal(incomplete.required,Math.ceil(count*.6));assert.equal(incomplete.passed,0);
  }
});

test('SLM assessment generation is localized and safely rejects duplicate options',()=>{
  const ru=questionsFor(words(10),'ru');assert.ok(ru);assert.ok(ru.hanzi_translation.every(q=>q.options.some(value=>value.startsWith('значение'))));
  const tg=questionsFor(words(10),'tg');assert.ok(tg);assert.ok(tg.hanzi_translation.every(q=>q.options.some(value=>value.startsWith('маъно'))));
  const duplicated=words(10);duplicated[1].meaning_en=duplicated[0].meaning_en;
  const generated=questionsFor(duplicated,'en');assert.ok(generated);assert.ok(generated.hanzi_translation.every(q=>new Set(q.options).size===4));
});

test('SLM word scoring uses all three sections and exact 60 percent boundaries',()=>{
  for(const count of [10,11]){
    const questions=questionsFor(words(count),'en');
    const makeAnswers=passing=>{
      const answers={hanzi_translation:{},pinyin_hanzi:{},independent_writing:{}};
      for(const section of ['hanzi_translation','pinyin_hanzi'])for(const q of questions[section])answers[section][q.word_id]=q.answer;
      for(const q of questions.independent_writing){const index=Number(q.word_id.slice(1));if(index>=passing){answers.independent_writing[q.word_id]={skip:true};continue;}
        answers.independent_writing[q.word_id]={cells:[...q.hanzi].map(ch=>WRITING_ASSETS[ch].medians.map(stroke=>{
          const step=Math.max(1,Math.ceil(stroke.length/20));return stroke.filter((_,i)=>i%step===0).slice(0,40).map(([x,y])=>[Math.round(x/1024*1000),Math.round((900-y)/1024*1000)]);
        }))};
      }
      return answers;
    };
    const six=grade(questions,makeAnswers(6));assert.equal(six.passed,6);
    assert.equal(six.passed>=six.required,count===10);
    const changed=makeAnswers(6),target=questions.hanzi_translation.find(q=>Number(q.word_id.slice(1))<6);changed.hanzi_translation[target.word_id]=(target.answer+1)%target.options.length;
    assert.equal(grade(questions,changed).passed,5);
    if(count===11){const seven=grade(questions,makeAnswers(7));assert.equal(seven.passed,7);assert.equal(seven.passed>=seven.required,true);}
  }
});

test('delayed assessment scoring uses 90 percent with upward rounding while initial remains 60 percent',()=>{
  for(const count of [10,11]){
    const questions=questionsFor(words(count),'en');
    const answers={hanzi_translation:{},pinyin_hanzi:{},independent_writing:{}};
    for(const section of ['hanzi_translation','pinyin_hanzi'])for(const q of questions[section])answers[section][q.word_id]=q.answer;
    for(const q of questions.independent_writing){
      const index=Number(q.word_id.slice(1));
      if(index>=Math.ceil(count*.9)){answers.independent_writing[q.word_id]={skip:true};continue;}
      answers.independent_writing[q.word_id]={cells:[...q.hanzi].map(ch=>WRITING_ASSETS[ch].medians.map(stroke=>stroke.map(([x,y])=>[Math.round(x/1024*1000),Math.round((900-y)/1024*1000)])))};
    }
    const exact=grade(questions,answers,.9);
    assert.equal(exact.required,Math.ceil(count*.9));assert.equal(exact.passed,exact.required);
    assert.equal(exact.passed>=exact.required,true);
    const oneShortWord=Object.keys(answers.independent_writing).find(wordId=>answers.independent_writing[wordId].cells);
    // Make one currently passing word fail a section, preserving its other results.
    const sectionQ=questions.hanzi_translation.find(q=>q.word_id===oneShortWord);
    answers.hanzi_translation[oneShortWord]=(sectionQ.answer+1)%sectionQ.options.length;
    const below=grade(questions,answers,.9);assert.equal(below.passed,exact.required-1);assert.equal(below.passed>=below.required,false);
    assert.equal(grade(questions,answers,.6).required,Math.ceil(count*.6));
  }
});

test('SLM independent handwriting exposes one blank cell per Hanzi in a multi-character word',()=>{
  const source=words(10);source[0].hanzi=source[0].hanzi+source[1].hanzi;
  const attempt=questionsFor(source,'en');assert.ok(attempt);
  const question=publicQuestions(attempt).independent_writing.find(row=>row.word_id===source[0].word_id);
  assert.equal(question.writing_cells,2);assert.equal('hanzi' in question,false);
});

test('SLM final exam sample sizes are dynamic, rounded upward, and match approved HSK 1–4 sizes',()=>{
  assert.deepEqual([319,216,536,1128].map(finalExamSampleSize),[96,65,161,339]);
  assert.equal(finalExamSampleSize(1),1);assert.equal(finalExamSampleSize(0),0);
});

test('final exam sections contain only the selected sample while distractors can use the full level bank',()=>{
  const bank=words(120),sample=bank.slice(30,40),questions=questionsFor(sample,'tg',bank);
  assert.ok(questions);
  for(const section of ['hanzi_translation','pinyin_hanzi','independent_writing']){
    assert.equal(questions[section].length,10);
    assert.deepEqual(new Set(questions[section].map(question=>question.word_id)),new Set(sample.map(word=>word.word_id)));
  }
  assert.ok(questions.hanzi_translation.every(question=>question.options.length===4&&new Set(question.options).size===4));
  assert.ok(questions.pinyin_hanzi.every(question=>question.options.length===4&&new Set(question.options).size===4));
  const payload=JSON.stringify(publicQuestions(questions));assert.equal(payload.includes('"answer"'),false);assert.equal(payload.includes('"hanzi"'),false);
});
