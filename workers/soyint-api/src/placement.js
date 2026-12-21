export const PLACEMENT_BANK_VERSION = 'hsk-pinyin-v1';
export const PLACEMENT_QUESTION_COUNT = 20;
const APPROVED = new Set(['founder_approved', 'human_approved', 'verified', 'approved']);

function shuffle(items) {
  const out=[...items];
  for(let i=out.length-1;i>0;i--){const bytes=crypto.getRandomValues(new Uint32Array(1));const j=bytes[0]%(i+1);[out[i],out[j]]=[out[j],out[i]];}
  return out;
}

export function validatedQuestionWords(records, level) {
  const seen=new Set(), words=[];
  for(const row of records||[]) {
    let word=row;
    if(typeof row?.payload_json==='string'){try{word=JSON.parse(row.payload_json);}catch{continue;}}
    if(String(word?.level||level)!==String(level)||!APPROVED.has(word?.verification_status)||typeof word?.word_id!=='string'||!word.word_id||typeof word?.hanzi!=='string'||!word.hanzi.trim()||typeof word?.pinyin!=='string'||!word.pinyin.trim())continue;
    const key=word.hanzi.trim();if(seen.has(key))continue;seen.add(key);
    words.push({word_id:String(word.word_id||''),hanzi:key,pinyin:word.pinyin.trim()});
  }
  return words;
}

export function createPlacementQuestions(records, level, count=PLACEMENT_QUESTION_COUNT) {
  const bank=validatedQuestionWords(records,level);
  if(!Number.isInteger(count)||count<1||bank.length<count+3)return null;
  const targets=shuffle(bank).slice(0,count);
  return targets.map(target=>{
    const distractors=shuffle(bank.filter(word=>word.word_id!==target.word_id&&word.hanzi!==target.hanzi)).slice(0,3);
    if(distractors.length!==3)return null;
    const options=shuffle([{id:crypto.randomUUID(),text:target.hanzi,correct:true},...distractors.map(word=>({id:crypto.randomUUID(),text:word.hanzi,correct:false}))]);
    return {id:crypto.randomUUID(),pinyin:target.pinyin,options:options.map(({id,text})=>({id,text})),correct_choice_id:options.find(option=>option.correct).id,word_id:target.word_id};
  });
}

export function publicPlacementQuestions(questions, language='en') {
  const prompts={en:'Choose the Hanzi that matches this Pinyin.',ru:'Выберите иероглиф, соответствующий этому пиньиню.',tg:'Иероглиферо интихоб кунед, ки ба ин пинйин мувофиқат мекунад.'};
  return (questions||[]).map(question=>({id:question.id,prompt:prompts[language]||prompts.en,pinyin:question.pinyin,options:(question.options||[]).map(({id,text})=>({id,text}))}));
}

export function gradePlacementQuestions(questions, answers) {
  if(!Array.isArray(questions)||!Array.isArray(answers)||answers.length!==questions.length)return null;
  const questionMap=new Map(questions.map(question=>[question.id,question]));
  if(new Set(answers.map(answer=>answer?.question_id)).size!==answers.length)return null;
  let correct=0;
  for(const answer of answers){
    const question=questionMap.get(answer?.question_id);
    if(!question||!question.options?.some(option=>option.id===answer?.choice_id))return null;
    if(question.correct_choice_id===answer.choice_id)correct++;
  }
  return {correct,total:questions.length,percent:Math.round(correct*100/questions.length)};
}

export function recommendedLevel(currentLevel, score) {
  const current=Number(currentLevel);
  if(!Number.isInteger(current)||current<1||current>4)return null;
  return Number(score?.correct)*100>Number(score?.total)*80&&current<4?current+1:current;
}
