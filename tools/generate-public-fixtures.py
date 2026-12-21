#!/usr/bin/env python3
"""Generate disposable synthetic test inputs. Never use these in production."""
import argparse, gzip, hashlib, json, os, struct, zlib
from pathlib import Path
from datetime import datetime, timezone

p=argparse.ArgumentParser()
p.add_argument('--local',action='store_true')
args=p.parse_args()
if not args.local and os.environ.get('CI') != 'true':
    raise SystemExit('Use --local for isolated testing or CI=true in CI')
root=Path(__file__).resolve().parents[1]
def write(name,data):
    f=root/name
    f.parent.mkdir(parents=True,exist_ok=True)
    f.write_bytes(data if isinstance(data,bytes) else data.encode())
def encoded(obj): return json.dumps(obj,ensure_ascii=False,separators=(',',':')).encode()
def digest(b): return hashlib.sha256(b).hexdigest()
def js(name,obj): write(name,encoded(obj))
app='apps/chai/'
data=app+'src/features/learning/data/'
levels=[]
manifest={'schema_version':1,'levels':{}}
for level in range(1,5):
    words=[]
    for i in range(10):
        n=(level-1)*10+i+1
        words.append({'word_id':f'WORD-{n:06}','level':str(level),'hanzi':chr(0x4e00+n),
          'pinyin':'synthetic','meaning_en':[{'value':f'Synthetic word {n}'}],
          'meaning_ru':[{'value':f'Synthetic RU {n}'}],'meaning_tg':[{'value':f'Synthetic TG {n}'}],
          'part_of_speech':'test','source_sequence':n,'verification_status':'unverified',
          'linguistic_review_status':'AI_DRAFT','examples_en':[]})
    raw=encoded({'schema_version':1,'level':level,'records':words})
    write(app+f'public/curriculum/v1/hsk-{level}.json',raw)
    manifest['levels'][str(level)]={'count':len(words),'package_sha256':digest(raw)}
    levels.append({'level':str(level),'lessons':[{'lesson_id':f'hsk-{level}-v2-lesson-001',
       'curriculum_version':2,'title':{k:f'{v} {level:03}' for k,v in [('en','Lesson'),('ru','Урок'),('tg','Дарси')]},
       'word_ids':[w['word_id'] for w in words]}]})
js(app+'public/curriculum/v1/manifest.json',manifest)
lessons={'schema_version':2,'active_curriculum_version':2,'levels':levels}
js(data+'slm-lessons-public.json',lessons)
js(data+'radicals.json',[{'id':f'synthetic-radical-{i:03}','verification_status':'unverified',
  'tajik_translation_status':'AI_DRAFT','localization_status':'synthetic_unreviewed'} for i in range(214)])
record={'public_id':'UNI-SYNTHETIC-1','university_name':{'en':'Synthetic University'},
 'city':'Synthetic City','province':'Synthetic Province','country':'Synthetic Country',
 'program':{'program_ref':'SYNTHETIC-PROGRAM-1','soy_program_code':'SY-PUBLIC-1',
 'offer_status':'Available','name':{'en':'Synthetic language'},'catalog_type':'language',
 'degree_level':'','majors':[],'academic_fields':[],'languages':['Synthetic'],'duration':None,
 'fees':[],'intakes':[],'requirements':[],'photo_url':None,'photo_image_kind':None}}
snap=encoded({'schema_version':1,'source_version':'synthetic-v1',
 'as_of':datetime.now(timezone.utc).isoformat(),'catalog':{'records':[record],'total':1,
 'cursor':0,'limit':100,'next_cursor':None,'facets':{}}})
write(app+'public/catalogue/universities-v1.json',snap)
js(app+'public/catalogue/universities-v1.metadata.json',{'sha256':digest(snap),'gzip_sha256':digest(gzip.compress(snap,mtime=0)),'record_count':1})
pins=[digest(f'synthetic-fixture-pin-{i}'.encode()) for i in range(29)]
pinjs='export const PRIVATE_PINS = '+json.dumps(pins)+';\n'
write('workers/soyint-api/src/release-private-data.js',pinjs+
 'export const PRIVATE_IDS = ["BOOKVOC-HSK4-012345abcdef"]; export const DERIVED_MANIFEST_SHA256 = PRIVATE_PINS[0], DERIVED_PINS = [], LISTENING_PINS = new Set(), SCREEN_WORD_PINS = new Set(), CLEAN_WORD_PIN = PRIVATE_PINS[0];\n')
write('admin-site/src/release-private-data.js',pinjs)
write('workers/soyint-api/src/writing-reference.js','export const WRITING_REFERENCE = '+json.dumps({'杯':{'levels':[1],'stroke_count':1}},ensure_ascii=False)+';\n')
write('workers/soyint-api/src/writing-assets.generated.js','export const WRITING_ASSETS = '+json.dumps({'杯':{'strokes':['M 0 0 L 1 1'],'medians':[[[0,0],[1,1]]],'stroke_count':1}},ensure_ascii=False)+';\n')
write('workers/soyint-api/src/source-catalogue-translations.js','export const catalogueTranslations = {institutions:{},programmes:{},locations:{},facts:{}};\n')
files=['workers/soyint-api/src/release-private-data.js','admin-site/src/release-private-data.js']
js('tools/release-inputs-manifest.json',{'synthetic':True,'files':{f:digest((root/f).read_bytes()) for f in files}})
# Entirely original geometric artwork, drawn without external assets.
svg='<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 128 128"><rect width="128" height="128" rx="24" fill="#28594c"/><path d="M88 35C51 19 35 46 63 61L78 69C97 80 82 104 42 91" fill="none" stroke="#f4ead6" stroke-width="9" stroke-linecap="round"/></svg>\n'
for f in ['soy-dark.svg','soy-light.svg','soy-mark.svg','soy-mono.svg']:
    write(app+'public/brand/'+f,svg)
for f in ['src/assets/soy-int-app.svg','src/features/account/assets/soyki-reading.svg','src/features/account/assets/soyki-thinking.svg']:
    write(app+f,svg)
def png(n):
    def chunk(t,b): return struct.pack('!I',len(b))+t+b+struct.pack('!I',zlib.crc32(t+b)&0xffffffff)
    rows=b''.join(b'\0'+b''.join(bytes((40,89,76,255)) if (x+y)%max(2,n//4) else bytes((244,234,214,255)) for x in range(n)) for y in range(n))
    return b'\x89PNG\r\n\x1a\n'+chunk(b'IHDR',struct.pack('!2I5B',n,n,8,6,0,0,0))+chunk(b'IDAT',zlib.compress(rows))+chunk(b'IEND',b'')
for f,n in [('public/brand/soy-180.png',180),('public/brand/soy-192.png',192),('public/brand/soy-512.png',512),('public/brand/soy-social.png',256),('public/assets/soy-int-logo.png',128)]:
    write(app+f,png(n))
for page in ('privacy','terms'):
    write(app+f'public/{page}/index.html',f'<!doctype html><html lang="en"><title>Synthetic {page} fixture</title><p>Non-production test fixture.</p></html>\n')
print('Synthetic fixture lesson SHA256:',digest(encoded(lessons)))
