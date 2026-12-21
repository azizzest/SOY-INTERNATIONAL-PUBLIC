import test from "node:test";
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import {createHash} from "node:crypto";
import {publicCurriculumPage} from "../src/features/learning/public-curriculum-page.mjs";
const root = new URL("../public/curriculum/v1/", import.meta.url);
const manifest = JSON.parse(readFileSync(new URL("manifest.json",root)));
const wordFields = new Set("word_id level hanzi pinyin meaning_en meaning_ru meaning_tg part_of_speech source_sequence verification_status linguistic_review_status examples_en".split(" "));
const exampleFields = new Set("example_zh example_en pinyin translation_ru translation_tg".split(" "));
for (let level=1;level<=4;level++) test(`HSK ${level} package integrity and paging`,()=>{
 const bytes=readFileSync(new URL(`hsk-${level}.json`,root));
 assert.equal(createHash("sha256").update(bytes).digest("hex"),manifest.levels[level].package_sha256);
 const data=JSON.parse(bytes);
 assert.equal(data.records.length,manifest.levels[level].count);
 for (const word of data.records) {
  assert.ok(Object.keys(word).every(key=>wordFields.has(key)));
  for (const example of word.examples_en||[]) assert.ok(Object.keys(example).every(key=>exampleFields.has(key)));
 }
 const records=[];
 for(let cursor=0;cursor!==null;) {
  const page=publicCurriculumPage(data,level,cursor,37);
  records.push(...page.records); cursor=page.next_cursor;
 }
 assert.deepEqual(records,data.records);
 assert.equal(publicCurriculumPage(data,level+1,0,37),null);
});

test("published lessons resolve from static records without changing canonical order", async () => {
  const {publicCurriculumLesson}=await import("../src/features/learning/public-curriculum-page.mjs");
  const {lessonsForLevel}=await import("../src/features/learning/curriculum.mjs");
  const {readFileSync}=await import("node:fs");
  for(let level=1;level<=4;level++){
    const data=JSON.parse(readFileSync(new URL(`../public/curriculum/v1/hsk-${level}.json`,import.meta.url)));
    for(const lesson of lessonsForLevel(level)){
      const page=publicCurriculumLesson(data,level,lesson);
      assert.deepEqual(page?.records.map(row=>row.word_id),lesson.word_ids);
      assert.equal(publicCurriculumLesson(data,level,{...lesson,word_ids:[...lesson.word_ids.slice(0,-1),"missing"]}),null);
    }
  }
});
