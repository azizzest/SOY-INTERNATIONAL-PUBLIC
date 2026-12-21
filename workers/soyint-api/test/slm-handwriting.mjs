import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import { WRITING_ASSETS } from '../src/writing-assets.generated.js';
import { compareWritingReferences, evaluateWriting, writingCharacters } from '../src/slm-handwriting.js';

const clamp = n => Math.min(1000,Math.max(0,Math.round(n)));
function traces(character, variation=0) {
  return WRITING_ASSETS[character].medians.map(stroke => stroke.map(([x,y],index) => [
    clamp(x/1024*1000+variation+variation/3*Math.sin(index*1.3)),
    clamp((900-y)/1024*1000-variation+variation/3*Math.cos(index*1.1))
  ]));
}

test('all published Han characters have canonical references and exact traces are accepted',()=>{
  const words=[1,2,3,4].flatMap(level=>JSON.parse(readFileSync(new URL(
    '../../../apps/chai/public/curriculum/v1/hsk-'+level+'.json',import.meta.url))).records);
  const characters=new Set(words.flatMap(row=>writingCharacters(row.hanzi)));
  assert.equal(words.length,2199);
  assert.equal(characters.size,1170);
  for(const word of words)assert.ok(writingCharacters(word.hanzi).length);
  for(const char of characters){
    assert.ok(WRITING_ASSETS[char],char);
    assert.equal(evaluateWriting([traces(char)],[WRITING_ASSETS[char]],{guided:true}).outcome,'passed',char);
  }
});

test('real reference templates compose in sequence and allow modest variation',()=>{
  const letters=writingCharacters('3D打印');
  assert.deepEqual(letters,['打','印']);
  const references=letters.map(char=>WRITING_ASSETS[char]);
  for(const shift of [-26,0,26]){
    const cells=letters.map(char=>traces(char,shift));
    assert.equal(evaluateWriting(cells,references,{guided:true}).outcome,'passed');
    assert.equal(evaluateWriting(cells.toReversed(),references).outcome,'failed');
  }
});

test('empty inputs, incorrect shapes, displaced strokes, reversals and scribbles are rejected',()=>{
  const reference=[WRITING_ASSETS['三']];
  const canonical=traces('三');
  assert.equal(evaluateWriting([[]],reference).reason,'empty');
  assert.equal(evaluateWriting([traces('上')],reference).outcome,'failed');
  assert.equal(evaluateWriting([canonical.map(stroke=>stroke.toReversed())],reference).outcome,'failed');
  assert.equal(evaluateWriting([canonical.map(stroke=>stroke.map(([x,y])=>[x,Math.round(y*0.2)]))],reference).outcome,'failed');
  const scribble=[[110,280],[885,780],[300,320],[600,650],[200,900],[800,100]];
  assert.equal(evaluateWriting([[scribble,scribble,scribble]],reference).outcome,'failed');
});

test('stroke count and stroke order remain authoritative while natural position variation is tolerated',()=>{
  const character='三',reference=WRITING_ASSETS[character],correct=traces(character);
  assert.equal(evaluateWriting([[...correct,correct.at(-1)]],[reference]).reason,'strokeCount');
  assert.equal(evaluateWriting([[correct[1],correct[0],correct[2]]],[reference]).outcome,'failed');
  assert.equal(evaluateWriting([traces(character,26)],[reference]).outcome,'passed');
  const shifted=correct.map(stroke=>stroke.map(([x,y])=>[x+170,y]));
  assert.equal(evaluateWriting([shifted],[reference]).outcome,'failed');
});

test('guided legacy Writer tolerance accepts a locally accepted trace but rejects wrong characters, order, and confusables',()=>{
  const character='三',reference=WRITING_ASSETS[character],scale=280/1024,yOrigin=320-(20+124*scale);
  const alternatives=compareWritingReferences(WRITING_ASSETS);
  const clamp=n=>Math.max(0,Math.min(1000,Math.round(n)));
  const offsetTrace=reference.medians.map(stroke=>stroke.map(([x,y])=>{
    const pointerX=20+x*scale+20,pointerY=yOrigin-y*scale+20;
    const hanziX=(pointerX-20)/scale,hanziY=(yOrigin-pointerY)/scale;
    return [clamp(hanziX/1024*1000),clamp((900-hanziY)/1024*1000)];
  }));
  assert.equal(evaluateWriting([offsetTrace],[reference],{guided:true}).outcome,'passed');
  assert.equal(evaluateWriting([traces('上')],[reference],{guided:true,alternatives}).outcome,'failed');
  const correctStrokeOrder=traces(character);
  assert.equal(evaluateWriting([[correctStrokeOrder[1],correctStrokeOrder[0],correctStrokeOrder[2]]],[reference],{guided:true,alternatives}).outcome,'failed');
  assert.equal(evaluateWriting([traces(character).map(stroke=>stroke.toReversed())],[reference],{guided:true,alternatives}).outcome,'failed');
  assert.equal(evaluateWriting([traces('入')],[WRITING_ASSETS['八']],{guided:true,alternatives}).outcome,'failed');
});

test('canonical templates for four confusable character pairs are distinguished',()=>{
  const alternatives=compareWritingReferences(WRITING_ASSETS);
  for(const [actual,expected] of [['八','入'],['天','夫'],['儿','几'],['已','己']]){
    assert.equal(evaluateWriting([traces(actual)],[WRITING_ASSETS[expected]],{alternatives}).outcome,'failed');
  }
});

test('synthetic reference benchmark measures perturbation tolerance and wrong-character rejection',()=>{
  const alternatives=compareWritingReferences(WRITING_ASSETS);
  const entries=Object.entries(WRITING_ASSETS);
  const perturb=(reference,scale,shift)=>reference.medians.map(stroke=>stroke.map(([x,y],index)=>
    [x/1024,(900-y)/1024].map((value,axis)=>clamp(1000*((value-.5)*scale+.5)+shift+6*Math.sin(index+axis)))));
  const accepted=(ink,reference)=>evaluateWriting([ink],[reference],{alternatives}).outcome==='passed';
  for(const [scale,shift,expected] of [[1,0,1170],[.94,22,1170],[.84,45,531]]){
    assert.equal(entries.filter(([,reference])=>accepted(perturb(reference,scale,shift),reference)).length,expected);
  }
  let checked=0;
  for(const [character,reference] of entries){
    const ink=perturb(reference,1,0);
    for(const [other,comparison] of entries){
      if(character===other||reference.medians.length!==comparison.medians.length)continue;
      assert.equal(accepted(ink,comparison),false,character+' accepted as '+other);
      checked++;
    }
  }
  assert.equal(checked,121712);
});
