const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const vm=require('node:vm');
const {EventEmitter}=require('node:events');
const test=require('node:test');
const {documentRenderer}=require('../lib/document-pdf');
let rendered=[];
let textAlignments=[];
class CapturedPdf extends EventEmitter{
  constructor(options){super();this.y=40;this.page={width:options.size==='LETTER'?612:595};rendered=[];textAlignments=[];}
  text(value,...args){rendered.push(String(value));const options=args[2];if(options?.align)textAlignments.push({value:String(value),align:options.align,x:args[0],width:options.width,pageWidth:this.page.width});this.y+=10;return this;}
  font(){return this;} fontSize(){return this;} fillColor(){return this;}
  moveTo(){return this;} lineTo(){return this;} strokeColor(){return this;}
  rect(){return this;} lineWidth(){return this;} stroke(){return this;} image(){return this;}
  heightOfString(){return 18;} addPage(){this.y=40;return this;}
  end(){this.emit('data',Buffer.from('%PDF-test'));this.emit('end');}
}
function loadRenderer(PDFDocument){
  return documentRenderer(PDFDocument,path.join(__dirname,'..','public'));
}
const record={id:'QA-QUOTE',revision:3,date:'2026-10-05',expiry:'2026-11-19',customer:'PDF review client',items:[{desc:'Helm fabric',item:'Fabric',qty:2.5,price:127.5,unitCost:987654321,markupPercent:54321}],introduction:'Reupholster the guest chairs.'};
test('PDF quote omits internal revision numbers and prints only selling amounts',async()=>{
  await loadRenderer(CapturedPdf)({kind:'quote',record});
  const output=rendered.join('\n');
  assert.match(output,/Quote number: QA-QUOTE/);assert.doesNotMatch(output,/Revision\s*3|\br3\b/);assert.match(output,/valid until 2026-11-19/);
  assert.match(output,/collection and delivery within a 5km radius/);assert.doesNotMatch(output,/10km radius/);
  assert(!output.includes('valid for 30 days'));
  const endNote=textAlignments.find(item=>item.value==='E&OE. Produced by UW');assert.equal(endNote?.align,'center');assert.equal(endNote.x+endNote.width/2,endNote.pageWidth/2);
  assert(!output.includes('987654321')&&!output.includes('54321')&&!/unitCost|markupPercent/.test(output));
  assert(output.includes(Number(318.75).toLocaleString('en-ZA',{minimumFractionDigits:2,maximumFractionDigits:2})));
});
test('quote revisions stay visible in the system but are absent from the print preview',()=>{
  let html='';
  const context=vm.createContext({
    DB:{meta:{},quotes:[record]},escapeHtml:String,viewerControls:()=>'',documentLineDescription:item=>item.desc,
    documentVatNote:()=>'',R:value=>'R '+Number(value||0).toFixed(2),money:value=>Number(value||0).toFixed(2),
    whatsappIcon:'',modal:value=>{html=value;},docMatches:()=>true,sortDocumentsByDate:rows=>rows,
    docFilterHtml:()=>'',quoteValidity:()=> 'Valid',
  });
  vm.runInContext(fs.readFileSync(path.join(__dirname,'..','public','js','document-views.js'),'utf8'),context);
  context.viewQuote(record.id);
  const previewHtml=html;
  assert.doesNotMatch(previewHtml,/Revision\s*3|\br3\b/);
  assert.match(previewHtml,/collection and delivery within a 5km radius/);assert.doesNotMatch(previewHtml,/10km radius/);
  vm.runInContext(fs.readFileSync(path.join(__dirname,'..','public','js','quotes.js'),'utf8'),context);
  const listPane={innerHTML:''};
  context.vQuotes(listPane);
  const listHtml=listPane.innerHTML;
  assert.match(listHtml,/\bQA-QUOTE · r3\b/);
  assert.match(listHtml,/>Revisions</);
});
test('historical quote without expiry does not invent a validity period',async()=>{
  await loadRenderer(CapturedPdf)({kind:'quote',record:{...record,expiry:''}});
  assert(rendered.join('\n').includes('validity must be confirmed'));
});
test('invoice rendering keeps internal pricing metadata private',async()=>{
  await loadRenderer(CapturedPdf)({kind:'invoice',record});
  assert(!rendered.join('\n').includes('987654321'));
  const endNote=textAlignments.find(item=>item.value==='E&OE. Produced by UW');assert.equal(endNote?.align,'center');assert.equal(endNote.x+endNote.width/2,endNote.pageWidth/2);
});

test('default VAT wording removes Not charged and stays consistent across invoices and quotes',async()=>{
  const {documentVatNote}=require('../public/js/document-format');
  const expected='*Prices are Exclusive of VAT, To be Invoiced.';
  assert.equal(documentVatNote({},{}),expected);
  assert.equal(documentVatNote({}, {vatNote:'*Prices are Exclusive of VAT, not charged'}),expected);
  assert.equal(documentVatNote({vatNote:'*Prices are Exclusive of VAT, not charged.'},{}),expected);
  assert.equal(documentVatNote({vatNote:'Prices are exclusive of VAT, not charged for, as stated in the original invoice.'},{}),'Prices are exclusive of VAT, as stated in the original invoice.');
  for(const kind of ['invoice','quote']){
    await loadRenderer(CapturedPdf)({kind,record,meta:{vatNote:'*Prices are Exclusive of VAT, not charged'}});
    const output=rendered.join('\n');
    assert(output.includes(expected));
    assert(!/not charged/i.test(output));
    assert(!output.includes('To be Invoiced. To be Invoiced.'));
  }
});

test('browser invoice and quote previews place the centered E&OE note after signatures',()=>{
  const {documentVatNote}=require('../public/js/document-format');
  const invoice={...record,vatNote:'*Prices are Exclusive of VAT, not charged'};
  let html='';
  const context=vm.createContext({
    DB:{meta:{vatNote:'*Prices are Exclusive of VAT, not charged',bank:'FNB',account:'123',branch:'001'},invoices:[invoice],quotes:[{...record,vatNote:''}]},
    escapeHtml:String,viewerControls:()=>'',documentLineDescription:item=>item.desc,documentVatNote,
    invTotal:item=>item.items.reduce((sum,line)=>sum+line.qty*line.price,0),
    R:value=>'R '+Number(value||0).toFixed(2),money:value=>Number(value||0).toFixed(2),
    statusBadge:()=>'',whatsappIcon:'',modal:value=>{html=value;},
  });
  vm.runInContext(fs.readFileSync(path.join(__dirname,'..','public/js/document-views.js'),'utf8'),context);
  context.viewInvoice(invoice.id);
  assert.match(html,/class="document-end-note"[^>]*>E&amp;OE\. Produced by UW/);
  assert(html.indexOf('document-end-note')>html.lastIndexOf('signature-grid'));
  assert(html.includes('*Prices are Exclusive of VAT, To be Invoiced.'));
  assert(!/not charged/i.test(html));
  context.viewQuote(record.id);
  assert.match(html,/class="document-end-note">E&amp;OE\. Produced by UW/);
  assert(html.indexOf('document-end-note')>html.lastIndexOf('signature-grid'));
  assert(html.includes('*Prices are Exclusive of VAT, To be Invoiced.'));
  assert(!/not charged/i.test(html));
});

test('settings displays the normalized default VAT wording',()=>{
  const index=fs.readFileSync(path.join(__dirname,'..','public/index.html'),'utf8');
  const start=index.indexOf('function vSettings(c){'),end=index.indexOf('/* ---------- Modal ---------- */',start);
  const context=vm.createContext({
    DB:{meta:{vatNote:'*Prices are Exclusive of VAT, not charged',fy:'2026'}},
    escapeHtml:String,documentVatNote:require('../public/js/document-format').documentVatNote,
    localServerOnly:true,serverConflict:null,
  });
  vm.runInContext(index.slice(start,end),context);
  const container={innerHTML:''};context.vSettings(container);
  assert(container.innerHTML.includes('*Prices are Exclusive of VAT, To be Invoiced.'));
  assert(!/not charged/i.test(container.innerHTML));
});

test('source-specific VAT wording is preserved in invoice and quote PDFs without adding tax again',async()=>{
  const vatNote='Source contract total includes VAT of R 20,179.38.';
  for(const kind of ['invoice','quote']){
    await loadRenderer(CapturedPdf)({kind,record:{...record,vatNote},meta:{vatNote:'Default prices exclude VAT'}});
    const output=rendered.join('\n');assert(output.includes(vatNote));assert(!output.includes('Default prices exclude VAT'));
    assert(output.includes(Number(318.75).toLocaleString('en-ZA',{minimumFractionDigits:2,maximumFractionDigits:2})));
  }
  const {documentVatNote}=require('../public/js/document-format');
  assert.equal(documentVatNote({vatNote:'  '},{vatNote:'Default VAT basis'}),'Default VAT basis');
});
if(process.env.UW_PRICING_PDF_OUTPUT){
  const render=loadRenderer(require('pdfkit'));
  render({kind:'quote',record}).then(bytes=>fs.writeFileSync(process.env.UW_PRICING_PDF_OUTPUT,bytes));
}

test('material descriptions appear once and custom item references do not leak into descriptions',()=>{
  const {documentLineDescription}=require('../public/js/document-format');
  assert.equal(documentLineDescription({item:'Fabric',desc:'Fabric - Fabric - Prasa'}),'Fabric - Prasa');
  assert.equal(documentLineDescription({item:'Foam',desc:'Foam - Foam - Yellow'}),'Foam - Yellow');
  assert.equal(documentLineDescription({item:'Fabric',desc:'Lounge suite - Fabric Stone'}),'Fabric Stone');
  assert.equal(documentLineDescription({item:'STOCK-123',desc:'High density foam'}),'High density foam');
  const productLine={item:'Fabric',desc:'1 x One Seater Couch - Standard - Fabric - Sage',quoteProductPrefix:true};
  assert.equal(documentLineDescription(productLine),'Fabric - Sage');
  assert.equal(documentLineDescription(productLine,{preserveProductPrefix:true}),productLine.desc);
  assert.equal(require('../public/js/document-format').documentLineProductPrefix(productLine),'1 x One Seater Couch - Standard');
});
test('quote PDF keeps preset product names while invoice descriptions stay category-focused',async()=>{
  const item={item:'Fabric',desc:'1 x One Seater Couch - Standard - Fabric - Sage',quoteProductPrefix:true,qty:6,price:120};
  await loadRenderer(CapturedPdf)({kind:'quote',record:{...record,items:[item]}});
  assert(rendered.includes(item.desc),'Issued quote line should retain the selected product and component');
  await loadRenderer(CapturedPdf)({kind:'invoice',record:{...record,items:[item]}});
  assert(rendered.some(line=>line.startsWith('Fabric - Sage')),'Invoice should retain its existing category-focused description');
  assert(!rendered.some(line=>line.includes('One Seater Couch')),'Invoice output should not inherit quote product prefixes');
});

test('real PDFs paginate long records and very long descriptions',async()=>{
  const PDFDocument=require('pdfkit'),{PDFDocument:Reader}=require('pdf-lib');
  const render=loadRenderer(PDFDocument);
  const many={...record,items:Array.from({length:65},(_,i)=>({item:'Labour',desc:`Distinct work line ${i+1}: strip and prepare the chair frame`,qty:2,price:195}))};
  for(const kind of ['invoice','quote']){
    const document=await Reader.load(await render({kind,record:many}));assert(document.getPageCount()>1);
    const huge=await Reader.load(await render({kind,record:{...record,items:[{desc:'Long specification '.repeat(1400),qty:1,price:195}]}}));assert(huge.getPageCount()>1);
  }
});
