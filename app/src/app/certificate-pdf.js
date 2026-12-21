const encoder=new TextEncoder();
const concat=chunks=>{const size=chunks.reduce((sum,chunk)=>sum+chunk.length,0),result=new Uint8Array(size);let offset=0;for(const chunk of chunks){result.set(chunk,offset);offset+=chunk.length;}return result;};

export function createCertificatePdf(jpeg,width,height){
  const image=jpeg instanceof Uint8Array?jpeg:new Uint8Array(jpeg);
  if(image.length<4||image[0]!==0xff||image[1]!==0xd8||image.at(-2)!==0xff||image.at(-1)!==0xd9)throw new TypeError('certificate_image_must_be_jpeg');
  if(!Number.isInteger(width)||!Number.isInteger(height)||width<100||height<100||width>5000||height>5000)throw new RangeError('certificate_image_dimensions_invalid');
  const pdfObjects=[
    '<< /Type /Catalog /Pages 2 0 R >>',
    '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 841.89 595.28] /Resources << /XObject << /Cert 4 0 R >> >> /Contents 5 0 R >>'
  ];
  const imagePrefix=encoder.encode(`<< /Type /XObject /Subtype /Image /Width ${width} /Height ${height} /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length ${image.length} >>\nstream\n`);
  const imageObject=concat([imagePrefix,image,encoder.encode('\nendstream')]);
  const content=encoder.encode('q\n841.89 0 0 595.28 0 0 cm\n/Cert Do\nQ\n');
  const contentObject=concat([encoder.encode(`<< /Length ${content.length} >>\nstream\n`),content,encoder.encode('endstream')]);
  const header=Uint8Array.from([0x25,0x50,0x44,0x46,0x2d,0x31,0x2e,0x34,0x0a,0x25,0xe2,0xe3,0xcf,0xd3,0x0a]);
  const chunks=[header],offsets=[0];let offset=header.length;
  for(const [index,body] of [...pdfObjects.map(value=>encoder.encode(value)),imageObject,contentObject].entries()){
    offsets.push(offset);const prefix=encoder.encode(`${index+1} 0 obj\n`),suffix=encoder.encode('\nendobj\n');chunks.push(prefix,body,suffix);offset+=prefix.length+body.length+suffix.length;
  }
  const xrefOffset=offset,xref=[`xref\n0 ${offsets.length}\n0000000000 65535 f \n`,...offsets.slice(1).map(value=>`${String(value).padStart(10,'0')} 00000 n \n`)].join('');
  chunks.push(encoder.encode(`${xref}trailer\n<< /Size ${offsets.length} /Root 1 0 R >>\nstartxref\n${xrefOffset}\n%%EOF\n`));
  return concat(chunks);
}
