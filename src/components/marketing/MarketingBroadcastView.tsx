import React, { useEffect, useMemo, useState } from 'react';
import { Filter, FileText, Mail, MessageCircle, Paperclip, Search, X } from 'lucide-react';
import { getSupabase } from '../../lib/supabaseClient';
import { LineMessagePreview } from '../LineMessagePreview';
import { renderPlaceholders } from '../../utils/placeholders';
import { PlaceholderAssist } from '../common/PlaceholderAssist';
import { EmailAttachmentsPicker } from '../common/EmailAttachmentsPicker';
import { insertOutboxRowsWithAttachmentFallback } from '../../services/outboundEmailAttachmentService';
import { formatAttachmentSize, type OutboundEmailAttachmentMeta } from '../../utils/outboundEmailAttachments';
import {
  buildEntityFilterOptions,
  matchesEntityFilter,
} from '../../utils/entityFilter';
import { DEFAULT_EMAIL_TEMPLATE_PRESETS } from './CommunicationTemplateLibraryView';
import { ListSkeleton } from '../common/LoadingSkeleton';



type Contact = { id:string; full_name:string|null; email:string|null; line_user_id:string|null; company_id:string|null };
type CrmRecord = Record<string, unknown> & { id?: string; company_id?: string | null; contact_id?: string | null; lead_id?: string | null };
type Segment = { id:string; name:string; entity_type:string; conditions:Record<string,unknown> };
const segmentEntityLabels:Record<string,string>={contacts:'連絡先',companies:'会社',prospects:'見込み企業',leads:'リード',deals:'商談',customers:'顧客'};
const segmentFieldLabels:Record<string,string>={email:'メールアドレス',full_name:'氏名',company_name:'会社名',industry:'業種',status:'ステータス',proposal_status:'商談状況',contract_status:'契約状況',source:'流入元'};
type Friend = { line_user_id:string; status:string; consent_status:string };
type Run = { id:string; name:string; channel:string; status:string; total_count:number; sent_count:number; failed_count:number; created_at:string };
type OutboxHistoryRow = { source_id:string|null; channel:string; status:string; subject:string|null; body_text:string; created_at:string };
type Channel = 'email'|'line';
type LineTemplate={id:string;name:string;reply_type:'text'|'image'|'flex'|'video';payload:Record<string,any>};
function summarizeBroadcastHistory(rows:OutboxHistoryRow[]):Run[]{
  const grouped=new Map<string,{id:string;name:string;channel:string;created_at:string;total_count:number;sent_count:number;failed_count:number;pending_count:number}>();
  rows.forEach(row=>{
    if(!row.source_id)return;
    const rawTitle=row.subject||row.body_text.slice(0,40)||'一斉配信';
    const resolvedTitle=renderPlaceholders(rawTitle,{
      recipient_name:'ご担当者',
      company_name:'貴社',
      form_title:'無料診断',
      document_title:'ご提案資料',
      booking_url:'',
      link_url:'',
      document_url:'',
      material_url:'',
    });
    const current=grouped.get(row.source_id)||{id:row.source_id,name:resolvedTitle,channel:row.channel,created_at:row.created_at,total_count:0,sent_count:0,failed_count:0,pending_count:0};
    current.total_count+=1;
    if(row.status==='sent')current.sent_count+=1;
    else if(row.status==='failed')current.failed_count+=1;
    else current.pending_count+=1;
    if(Date.parse(row.created_at)<Date.parse(current.created_at))current.created_at=row.created_at;
    grouped.set(row.source_id,current);
  });
  return [...grouped.values()].map(run=>({...run,status:run.pending_count?'sending':run.failed_count===0?'sent':run.sent_count===0?'failed':'partial'})).sort((a,b)=>Date.parse(b.created_at)-Date.parse(a.created_at)).slice(0,30)
}

export const OPT_OUT_FOOTER = `

--------------------------------------------------
【特定電子メール法に基づく表示】
送信者: 有限会社MST 営業推進部
本メールはウェブサイト等の公開情報に基づき、貴社の事業成長に資するご提案としてお送りしております。
今後のご案内・配信がご不要の場合は、大変お手数ですが本メール宛に「配信停止」とご返信いただくか、担当者までご連絡いただけますようお願い申し上げます。
--------------------------------------------------`;

export const MarketingBroadcastView: React.FC<{initialChannel?:Channel}> = ({initialChannel}) => {
  const [contacts,setContacts]=useState<Contact[]>([]);
  const [segments,setSegments]=useState<Segment[]>([]);
  const [friends,setFriends]=useState<Record<string,Friend>>({});
  const [runs,setRuns]=useState<Run[]>([]);
  const [companies,setCompanies]=useState<Record<string,Record<string,unknown>>>({});
  const [prospects,setProspects]=useState<CrmRecord[]>([]);
  const [leads,setLeads]=useState<CrmRecord[]>([]);
  const [deals,setDeals]=useState<CrmRecord[]>([]);
  const [customers,setCustomers]=useState<CrmRecord[]>([]);
  const [channel,setChannel]=useState<Channel>(initialChannel||'email');
  const [segmentId,setSegmentId]=useState('all');
  const [selected,setSelected]=useState<string[]>([]);
  const [audienceMode,setAudienceMode]=useState<'crm'|'prospect_outreach'>('crm');
  const [selectedProspectIds,setSelectedProspectIds]=useState<string[]>([]);
  const [subject,setSubject]=useState('');
  const [body,setBody]=useState('');
  const [emailTemplates,setEmailTemplates]=useState<any[]>([]);
  const [lineTemplates,setLineTemplates]=useState<LineTemplate[]>([]);
  const [selectedEmailTemplateId,setSelectedEmailTemplateId]=useState('');
  const [selectedLineTemplateId,setSelectedLineTemplateId]=useState('');
  const [lineContentType,setLineContentType]=useState<'text'|'image'|'flex'|'video'>('text');
  const [videoUrl,setVideoUrl]=useState('');
  const [videoPreviewUrl,setVideoPreviewUrl]=useState('');
  const [lineAltText,setLineAltText]=useState('');
  const [lineFlexJson,setLineFlexJson]=useState('');
  const [consentBasis,setConsentBasis]=useState('');
  const [preview,setPreview]=useState(false);
  const [busy,setBusy]=useState(false);
  const [error,setError]=useState('');
  const [notice,setNotice]=useState('');

  const [batches,setBatches]=useState<any[]>([]);
  const [selectedBatchId,setSelectedBatchId]=useState<string>('all');
  const [appendOptOutNotice,setAppendOptOutNotice]=useState(true);
  const [recipientEntityFilter,setRecipientEntityFilter]=useState<string>('all');
  const [recipientSearch,setRecipientSearch]=useState<string>('');
  const [outreachSearch,setOutreachSearch]=useState<string>('');
  const [attachments,setAttachments]=useState<OutboundEmailAttachmentMeta[]>([]);
  const [uploadingAttachments,setUploadingAttachments]=useState(false);
  const [loading,setLoading]=useState(true);

  const db=getSupabase();
  useEffect(() => {
    if (initialChannel) {
      setChannel(initialChannel);
      if (initialChannel === 'line') {
        setAudienceMode('crm');
      }
    }
  }, [initialChannel]);

  useEffect(() => {
    if (audienceMode === 'prospect_outreach' && !consentBasis) {
      setConsentBasis('ウェブサイト等の公開情報およびAI企業調査に基づく営業アプローチ（特定電子メール法・配信停止案内付き）');
    }
  }, [audienceMode, consentBasis]);

  const selectedLineTemplate=lineTemplates.find(item=>item.id===selectedLineTemplateId&&item.reply_type===lineContentType);
  const previewFallbackContact:Contact={id:'preview',full_name:null,email:null,line_user_id:null,company_id:null};
  const fillForContact=(value:string,contact?:Contact|null)=>{const recipient=contact||previewFallbackContact;const company=recipient.company_id?companies[recipient.company_id]:undefined;const safeFullName=(recipient.full_name||'').trim()||'ご担当者';const safeCompanyName=String(company?.company_name||company?.name||'').trim()||'貴社';const values:Record<string,string>={recipient_name:safeFullName,company_name:safeCompanyName,form_title:'',document_title:'',document_url:'',document_content:'',link_url:''};return renderPlaceholders(value,values)};
  const fillLinePayload=(value:any,contact?:Contact|null):any=>{const recipient=contact||previewFallbackContact;return Array.isArray(value)?value.map(item=>fillLinePayload(item,recipient)):value&&typeof value==='object'?Object.fromEntries(Object.entries(value).filter(([key])=>key!=='storagePaths').map(([key,item])=>[key,fillLinePayload(item,recipient)])):typeof value==='string'?fillForContact(value,recipient):value};
  useEffect(()=>{
    let active=true;
    if(!db){setLoading(false);return;}
    setLoading(true);
    void Promise.all([
      db.from('contacts').select('id,full_name,email,line_user_id,company_id').order('full_name').limit(5000),
      db.from('crm_segments').select('id,name,entity_type,conditions').order('name'),
      db.from('line_friends').select('line_user_id,status,consent_status'),
      db.from('companies').select('id,company_name,industry').limit(500),
      db.from('prospects').select('id,company_id,source,status,email,opted_out,import_batch_id,source_url').limit(2000),
      db.from('leads').select('id,contact_id,status').limit(100),
      db.from('deals').select('id,lead_id,proposal_status').limit(100),
      db.from('customers').select('id,company_id,contract_status').limit(100),
      db.from('communication_outbox').select('source_id,channel,status,subject,body_text,created_at').in('source_type',['marketing_broadcast','marketing_outreach','marketing_automation']).order('created_at',{ascending:false}).limit(1000),
      db.from('communication_templates').select('id,name,channel,category,template_key,subject,body_text,updated_at').order('updated_at',{ascending:false}).limit(100),
      db.from('line_auto_reply_templates').select('id,name,reply_type,payload,created_at').order('created_at',{ascending:false}).limit(100),
      Promise.resolve(db.from('prospect_import_batches').select('id,batch_name,source_ai,total_records,imported_count,skipped_count,created_at').order('created_at',{ascending:false}).limit(100)).catch(()=>({data:[],error:null})),
    ]).then(([c,s,f,co,p,l,d,cu,h,et,lt,b])=>{
      if(!active)return;
      const failed=[c,s,f,co,p,l,d,cu,h,et,lt].find(x=>x.error)?.error;
      if(failed){setError(failed.message);return}
      setContacts((c.data||[]) as Contact[]);
      setSegments(((s.data||[]) as Segment[]).filter(x=>typeof x.conditions?.field==='string'&&Boolean(x.conditions.field.trim())));
      setFriends(Object.fromEntries((f.data||[]).map((x:any)=>[x.line_user_id,x])));
      setCompanies(Object.fromEntries((co.data||[]).map((x:any)=>[x.id,x])));
      setProspects((p.data||[]) as CrmRecord[]);
      setLeads((l.data||[]) as CrmRecord[]);
      setDeals(((d.data||[]) as any[]).map(row=>({...row, status: row.status || row.proposal_status, proposal_status: row.proposal_status})));
      setCustomers(((cu.data||[]) as any[]).map(row=>({...row, status: row.status || row.contract_status, contract_status: row.contract_status})));
      setRuns(summarizeBroadcastHistory((h.data||[]) as OutboxHistoryRow[]));
      const dbEmailTemplates = ((et.data||[]) as any[]).filter((item) => item.channel === 'email');
      setEmailTemplates(dbEmailTemplates.length > 0 ? dbEmailTemplates : DEFAULT_EMAIL_TEMPLATE_PRESETS);
      setLineTemplates((lt.data||[]) as LineTemplate[]);
      setBatches((b?.data||[]) as any[]);
    }).catch(e=>active&&setError(e.message||'一斉配信の読み込みに失敗しました。'))
    .finally(()=>{if(active)setLoading(false)});
    return()=>{active=false}
  },[]);

  const recipientEntityOptions = useMemo(
    () =>
      buildEntityFilterOptions(
        contacts.map((row) => ({
          companyName: row.company_id ? String(companies[row.company_id]?.company_name || companies[row.company_id]?.name || '') || null : null,
          personName: row.full_name || null,
        })),
      ),
    [contacts, companies],
  );
  const selectedSegment = segments.find(x=>x.id===segmentId);
  const allOutreachProspects = useMemo(() => {
    return prospects.filter(row => {
      const isAi = String(row.source || '').includes('外部AI調査');
      const notOptedOut = row.opted_out !== true;
      const hasCompany = Boolean(row.company_id && companies[String(row.company_id)]);
      return isAi && notOptedOut && hasCompany;
    });
  }, [prospects, companies]);

  const outreachProspects = useMemo(() => {
    const q = outreachSearch.trim().toLowerCase();
    return allOutreachProspects.filter(row => {
      const matchesBatch = selectedBatchId === 'all' || row.import_batch_id === selectedBatchId;
      if (!matchesBatch) return false;
      if (q) {
        const company = companies[String(row.company_id || '')] || {};
        const compName = String(company.company_name || company.name || '').toLowerCase();
        const email = String(row.email || '').toLowerCase();
        if (!compName.includes(q) && !email.includes(q)) return false;
      }
      return true;
    });
  }, [allOutreachProspects, companies, selectedBatchId, outreachSearch]);

  const selectedOutreachCompanies = useMemo(() => {
    return new Set(outreachProspects.filter(row=>selectedProspectIds.includes(String(row.id||''))).map(row=>String(row.company_id||'')));
  }, [outreachProspects, selectedProspectIds]);

  const crmSegmentMatched = useMemo(()=>{
    if(audienceMode!=='crm')return contacts;
    const segment=selectedSegment;
    if(!segment)return contacts;
    const field=typeof segment.conditions?.field==='string'?segment.conditions.field.trim():'';
    const value=String(segment.conditions?.value||'').trim().toLowerCase();
    const matches=(row:Record<string,unknown>)=>String(row[field]??'').toLowerCase().includes(value);
    if(!field)return [];
    if(segment.entity_type==='contacts'){
      return contacts.filter(row=>matches(row as unknown as Record<string,unknown>));
    }
    if(segment.entity_type==='companies'){
      const companyIds=new Set(Object.values(companies).filter(matches).map(x=>String(x.id||'')));
      return contacts.filter(row=>Boolean(row.company_id&&companyIds.has(row.company_id)));
    }
    if(segment.entity_type==='prospects'){
      const companyIds=new Set(prospects.filter(row=>matches(row)).map(row=>String(row.company_id||'')));
      return contacts.filter(row=>Boolean(row.company_id&&companyIds.has(row.company_id)));
    }
    if(segment.entity_type==='customers'){
      const companyIds=new Set(customers.filter(row=>matches(row)).map(row=>String(row.company_id||'')));
      return contacts.filter(row=>Boolean(row.company_id&&companyIds.has(row.company_id)));
    }
    if(segment.entity_type==='leads'){
      const contactIds=new Set(leads.filter(row=>matches(row)).map(row=>String(row.contact_id||'')).filter(Boolean));
      return contacts.filter(row=>contactIds.has(row.id));
    }
    if(segment.entity_type==='deals'){
      const leadIds=new Set(deals.filter(row=>matches(row)).map(row=>String(row.lead_id||'')).filter(Boolean));
      const contactIds=new Set(leads.filter(row=>leadIds.has(String(row.id||''))).map(row=>String(row.contact_id||'')).filter(Boolean));
      return contacts.filter(row=>contactIds.has(row.id));
    }
    return [];
  },[contacts,selectedSegment,companies,prospects,leads,deals,customers,audienceMode]);

  const eligible = useMemo(()=>{
    let rows=contacts;
    if(audienceMode==='prospect_outreach'){
      if(channel!=='email')return [];
      rows=contacts.filter(row=>Boolean(row.company_id&&selectedOutreachCompanies.has(row.company_id)));
    }else if(selectedSegment){
      rows=crmSegmentMatched;
    }
    const q = recipientSearch.trim().toLowerCase();
    return rows.filter(row=>{
      const channelOk = channel==='email'
        ? Boolean(row.email)
        : Boolean(row.line_user_id&&friends[row.line_user_id]?.status==='active'&&friends[row.line_user_id]?.consent_status==='opted_in');
      if (!channelOk) return false;
      const compName = row.company_id ? String(companies[row.company_id]?.company_name || companies[row.company_id]?.name || '') : '';
      if (!matchesEntityFilter(recipientEntityFilter, compName || null, row.full_name || null)) {
        return false;
      }
      if (q) {
        const compLower = compName.toLowerCase();
        const fullName = String(row.full_name || '').toLowerCase();
        const email = String(row.email || '').toLowerCase();
        if (!fullName.includes(q) && !compLower.includes(q) && !email.includes(q)) return false;
      }
      return true;
    });
  },[contacts,crmSegmentMatched,selectedSegment,companies,channel,friends,audienceMode,selectedOutreachCompanies,recipientEntityFilter,recipientSearch]);

  const audienceBreakdown = useMemo(()=>{
    if(audienceMode!=='crm')return null;
    const baseRows=selectedSegment?crmSegmentMatched:contacts;
    let missingEmail=0;
    let missingLineId=0;
    let inactiveLineFriend=0;
    let notOptedInLine=0;
    let channelReadyCount=0;
    for(const row of baseRows){
      if(channel==='email'){
        if(row.email){
          channelReadyCount+=1;
        }else{
          missingEmail+=1;
        }
      }else{
        if(!row.line_user_id){
          missingLineId+=1;
        }else{
          const friend=friends[row.line_user_id];
          if(!friend||friend.status!=='active'){
            inactiveLineFriend+=1;
          }else if(friend.consent_status!=='opted_in'){
            notOptedInLine+=1;
          }else{
            channelReadyCount+=1;
          }
        }
      }
    }
    const uiFilterExcluded=Math.max(0,channelReadyCount-eligible.length);
    const exclusionReasons:string[]=[];
    if(channel==='email'){
      exclusionReasons.push('メールアドレス未登録を自動除外');
    }else{
      exclusionReasons.push('LINE未連携・ブロック/無効・配信未同意を自動除外');
    }
    if(recipientEntityFilter!=='all'||recipientSearch.trim()!==''){
      exclusionReasons.push('画面上の検索・会社/担当者絞り込みを適用中');
    }
    return {
      listName:selectedSegment?selectedSegment.name:'全連絡先',
      entityLabel:selectedSegment?(segmentEntityLabels[selectedSegment.entity_type]||selectedSegment.entity_type):'連絡先',
      conditionFieldLabel:selectedSegment?((segmentFieldLabels[String(selectedSegment.conditions?.field||'')]||String(selectedSegment.conditions?.field||''))):'',
      conditionValue:selectedSegment?String(selectedSegment.conditions?.value||''):'',
      matchedTotal:baseRows.length,
      channelReadyCount,
      sendableCount:eligible.length,
      excludedTotal:Math.max(0,baseRows.length-eligible.length),
      missingEmail,
      missingLineId,
      inactiveLineFriend,
      notOptedInLine,
      uiFilterExcluded,
      exclusionReasons,
    };
  },[audienceMode,selectedSegment,crmSegmentMatched,contacts,channel,friends,eligible.length,recipientEntityFilter,recipientSearch]);

  const refreshRuns=async()=>{
    if(!db)return;
    const {data,error:e}=await db.from('communication_outbox').select('source_id,channel,status,subject,body_text,created_at').in('source_type',['marketing_broadcast','marketing_outreach','marketing_automation']).order('created_at',{ascending:false}).limit(1000);if(e)setError(e.message);else setRuns(summarizeBroadcastHistory((data||[]) as OutboxHistoryRow[]));
  };
  const selectAll=()=>setSelected(eligible.map(x=>x.id));
  const clearSelected=()=>setSelected([]);
  const toggle=(id:string)=>setSelected(current=>current.includes(id)?current.filter(x=>x!==id):[...current,id]);
  const selectedContacts=eligible.filter(x=>selected.includes(x.id));
  const previewContact:Contact=selectedContacts[0]||previewFallbackContact;

  const send=async()=>{
    if(!db||busy)return;
    setError('');setNotice('');
    const recipients=selectedContacts;
    if(!recipients.length){setError('送信対象がありません。対象を確認してください。');return}
    if(recipients.length>250){setError('一度に送信できる上限は250件です。対象を絞ってください。');return}
    if(!consentBasis.trim()){setError('配信同意・送信根拠を入力してください。');return}
    if(channel==='email'&&!subject.trim()){setError('メール件名を入力してください。');return}
    if(channel==='email'&&!body.trim()){setError('メール本文を入力してください。');return}
    if(channel==='line'&&lineContentType!=='text'&&!selectedLineTemplate){setError('選択した形式の保存済みLINEテンプレートを選んでください。');return}
    if(channel==='line'&&lineContentType==='flex'){
      const payload=selectedLineTemplate?.payload||{};const contents=payload.contents;
      if(!String(payload.altText||'').trim()||!contents||!['bubble','carousel'].includes(contents.type)){setError('Flexテンプレートの内容を確認してください。');return}
    }
    if(channel==='line'&&lineContentType==='image'){
      const payload=selectedLineTemplate?.payload||{};const urls=[payload.originalContentUrl,payload.previewImageUrl];
      if(urls.some(value=>typeof value!=='string'||!/^https:\/\//.test(value))){setError('画像テンプレートに公開HTTPS画像が必要です。');return}
    }
    if(channel==='line'&&lineContentType==='video'){
      const isHttps=(value:string)=>{try{return new URL(value).protocol==='https:'}catch{return false}};
      if(!selectedLineTemplate||!isHttps(videoUrl)||!isHttps(videoPreviewUrl)){setError('テンプレート管理で動画とプレビュー画像をアップロードしたテンプレートを選択してください。');return}
      if(videoUrl.length>2000||videoPreviewUrl.length>2000){setError('動画URLとプレビュー画像URLは2000文字以内にしてください。');return}
    }else if(channel==='line'&&lineContentType==='text'&&!body.trim()){setError('配信本文を入力してください。');return}
    if(channel==='email'&&uploadingAttachments){setError('添付ファイルのアップロード完了をお待ちください。');return}
    setBusy(true);
    try{
      const {data:sessionResult}=await db.auth.getSession();
      const session=sessionResult.session;
      if(!session?.access_token||!session.user){throw new Error('ログイン状態を確認できません。')}
      const broadcastId=crypto.randomUUID();
      const optOutSuffix = (channel==='email' && audienceMode==='prospect_outreach' && appendOptOutNotice) ? OPT_OUT_FOOTER : '';
      const emailAttachmentsSnapshot = channel === 'email' ? [...attachments] : [];
      const rows=recipients.map(contact=>({
        channel,recipient_contact_id:contact.id,recipient_address:channel==='email'?contact.email:contact.line_user_id,
        subject:channel==='email'?fillForContact(subject.trim(),contact):null,
        body_text:channel==='line'&&lineContentType!=='text'?`[${lineContentType==='image'?'画像':lineContentType==='video'?'動画':'Flex'}メッセージ]`:fillForContact(body.trim() + optOutSuffix,contact),
        line_message_payload:channel==='line'&&lineContentType!=='text'?{type:lineContentType,...fillLinePayload(selectedLineTemplate?.payload||{},contact),...(lineContentType==='video'||lineContentType==='image'?{originalContentUrl:videoUrl,previewImageUrl:videoPreviewUrl}:{})}:null,
        company_id:contact.company_id||null,source_type:audienceMode==='prospect_outreach'?'marketing_outreach':'marketing_broadcast',source_id:broadcastId,status:'queued',
        consent_confirmed_at:new Date().toISOString(),consent_basis:consentBasis.trim(),
      }));
      const {data:outbox,error:insertError}=await insertOutboxRowsWithAttachmentFallback(rows,emailAttachmentsSnapshot,'id,recipient_contact_id');
      if(insertError||!outbox)throw insertError||new Error('送信待ち記録を作成できませんでした。');
      let sent=0,failed=0;
      for(let offset=0;offset<outbox.length;offset+=4){
        const batch=outbox.slice(offset,offset+4);
        const results=await Promise.all(batch.map(async(row:any)=>{
          try{
            const response=await fetch('/api/communications/send',{method:'POST',headers:{'Content-Type':'application/json',Authorization:'Bearer '+session.access_token},body:JSON.stringify({outboxId:row.id,...(emailAttachmentsSnapshot.length>0?{attachments:emailAttachmentsSnapshot}:{})})});
            const result=await response.json().catch(()=>({}));
            return response.ok&&result.status==='sent';
          }catch{return false}
        }));
        sent+=results.filter(Boolean).length;failed+=results.length-results.filter(Boolean).length;
      }
      setNotice('配信を完了しました。送信済み '+sent+'件、失敗 '+failed+'件。個別結果と配信履歴は既存の送信記録に保存されています。');
      setSelected([]);if(failed===0)setAttachments([]);setPreview(false);await refreshRuns();
    }catch(e:any){setError(e?.message||'一斉配信に失敗しました。')}
    finally{setBusy(false)}
  };

  return <div className="space-y-5 text-slate-800">
    <section className="rounded-2xl border border-slate-200 bg-white p-5 shadow-xs space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 pb-3">
        <div>
          <h2 className="text-[19px] font-bold text-slate-800 tracking-tight">一斉配信（メール・LINE）</h2>
          <p className="mt-0.5 text-xs text-slate-500">
            CRM条件から対象を抽出したフォロー配信や、見込み企業への一括営業メールを送信します。
          </p>
        </div>
      </div>

      {error && <p role="alert" className="rounded-xl border border-rose-200 bg-rose-50 p-3 text-xs text-rose-800 shadow-2xs">{error}</p>}
      {notice && <p role="status" className="rounded-xl border border-emerald-200 bg-emerald-50 p-3 text-xs text-emerald-800 shadow-2xs">{notice}</p>}

      <div className="grid gap-4 md:grid-cols-2">
        <div>
          <span className="block text-xs font-bold text-slate-700 mb-1.5">配信チャネル</span>
          <div className="grid grid-cols-2 gap-2">
            <button
              type="button"
              onClick={() => {
                setChannel('email');
                setSelected([]);
                setPreview(false);
              }}
              className={`flex items-center justify-center gap-2 rounded-xl py-2 px-3 text-xs font-bold transition border cursor-pointer ${
                channel === 'email'
                  ? 'bg-purple-600 border-purple-600 text-white shadow-xs'
                  : 'bg-white border-slate-200 text-slate-700 hover:bg-slate-50'
              }`}
            >
              <Mail className="w-4 h-4" />
              <span>メール一斉配信</span>
            </button>
            <button
              type="button"
              onClick={() => {
                setChannel('line');
                setAudienceMode('crm');
                setSelected([]);
                setPreview(false);
              }}
              className={`flex items-center justify-center gap-2 rounded-xl py-2 px-3 text-xs font-bold transition border cursor-pointer ${
                channel === 'line'
                  ? 'bg-emerald-600 border-emerald-600 text-white shadow-xs'
                  : 'bg-white border-slate-200 text-slate-700 hover:bg-slate-50'
              }`}
            >
              <MessageCircle className="w-4 h-4" />
              <span>LINE一斉配信</span>
            </button>
          </div>
        </div>

        <label className="text-xs font-bold text-slate-700">配信対象の種類
          <select value={audienceMode} onChange={e=>{setAudienceMode(e.target.value as 'crm'|'prospect_outreach');setSelected([]);setSelectedProspectIds([]);setPreview(false);if(e.target.value==='prospect_outreach')setChannel('email')}} className="mt-1.5 block w-full rounded-xl border border-slate-200 bg-white p-2.5 text-xs text-slate-800 focus:border-purple-500 shadow-2xs">
            <option value="crm">CRM条件によるフォロー（連絡先・顧客）</option>
            {channel === 'email' && <option value="prospect_outreach">見込み企業への営業メール（AI調査対象）</option>}
          </select>
        </label>

        {audienceMode==='crm'&&(
          <div className="md:col-span-2 space-y-2.5">
            <label className="block text-xs font-bold text-slate-700">
              対象リスト
              <span className="ml-1.5 text-[11px] font-normal text-slate-500">（旧：配信セグメント）</span>
              {loading ? (
                <div className="mt-1.5 rounded-xl border border-slate-200 bg-slate-50 px-3 py-2.5 text-xs font-normal text-slate-500">
                  読み込み中…
                </div>
              ) : (
                <select
                  value={segmentId}
                  onChange={e=>{setSegmentId(e.target.value);setSelected([]);setPreview(false)}}
                  className="mt-1.5 block w-full rounded-xl border border-slate-200 bg-white p-2.5 text-xs font-normal text-slate-800 focus:border-purple-500 shadow-2xs"
                >
                  <option value="all">全連絡先から抽出（メールまたは有効なLINE連携済み友だち）</option>
                  {segments.map(x=><option key={x.id} value={x.id}>{x.name}（{segmentEntityLabels[x.entity_type]||x.entity_type}）</option>)}
                </select>
              )}
            </label>
            {!loading && segments.length === 0 && (
              <p className="text-[11px] text-slate-500">
                対象リストはまだありません。「対象リスト」タブから対象種別と条件を入力して「対象リストを保存」するとここで選べます。
              </p>
            )}
            {!loading && audienceBreakdown && (
              <div className="rounded-xl border border-slate-200 bg-slate-50/80 px-4 py-3 text-xs space-y-1.5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="font-bold text-slate-800">
                    対象リスト：{audienceBreakdown.listName}
                    {selectedSegment && (
                      <span className="ml-2 font-normal text-slate-500">
                        （{audienceBreakdown.entityLabel} · {audienceBreakdown.conditionFieldLabel} に「{audienceBreakdown.conditionValue}」を含む）
                      </span>
                    )}
                  </div>
                  <div className="font-bold text-purple-700 tabular-nums">
                    送信可能 {audienceBreakdown.sendableCount}名 / 該当 {audienceBreakdown.matchedTotal}名
                  </div>
                </div>
                <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-[11px] text-slate-600 tabular-nums">
                  <span>内訳：配信可能 {audienceBreakdown.sendableCount}件</span>
                  <span>除外合計 {audienceBreakdown.excludedTotal}件</span>
                  {channel === 'email' && audienceBreakdown.missingEmail > 0 && (
                    <span>（メール未登録 {audienceBreakdown.missingEmail}件）</span>
                  )}
                  {channel === 'line' && (
                    <span>
                      （LINE未連携 {audienceBreakdown.missingLineId}件 / ブロック・無効 {audienceBreakdown.inactiveLineFriend}件 / 未同意 {audienceBreakdown.notOptedInLine}件）
                    </span>
                  )}
                  {audienceBreakdown.uiFilterExcluded > 0 && (
                    <span>（検索・絞り込みで非表示 {audienceBreakdown.uiFilterExcluded}件）</span>
                  )}
                </div>
                <div className="text-[11px] text-slate-500">
                  除外条件：{audienceBreakdown.exclusionReasons.join(' ／ ')}
                </div>
              </div>
            )}
          </div>
        )}
      </div>

      {audienceMode==='prospect_outreach'&&<section className="rounded-xl border border-amber-200 bg-amber-50/50 p-4 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-amber-200/60 pb-2">
          <div>
            <div className="font-bold text-amber-900 text-xs">営業対象の見込み企業を選択（AI新規リスト）</div>
            <p className="text-[11px] text-slate-600">外部AI調査から登録した見込み企業（配信停止済みを除く）を対象にします。</p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <div className="relative">
              <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={outreachSearch}
                onChange={(e) => setOutreachSearch(e.target.value)}
                placeholder="企業名・メールで絞り込み..."
                className="rounded-lg border border-amber-300 bg-white pl-7 pr-2.5 py-1 text-xs text-slate-800 shadow-2xs"
              />
            </div>
            {batches.length > 0 && (
              <div className="flex items-center gap-1.5">
                <span className="text-[11px] font-bold text-slate-600">取込バッチ:</span>
                <select
                  value={selectedBatchId}
                  onChange={e => {
                    setSelectedBatchId(e.target.value);
                    setSelectedProspectIds([]);
                    setSelected([]);
                    setPreview(false);
                  }}
                  className="rounded-lg border border-amber-300 bg-white px-2 py-1 text-xs text-slate-800 shadow-2xs font-medium"
                >
                  <option value="all">すべてのバッチ (対象{allOutreachProspects.length}社)</option>
                  {batches.map(b => (
                    <option key={b.id} value={b.id}>
                      {b.batch_name} ({b.source_ai || 'AI'} · {b.imported_count || 0}社)
                    </option>
                  ))}
                </select>
              </div>
            )}
          </div>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => {
                const ids = outreachProspects.map(r => String(r.id || ''));
                setSelectedProspectIds(ids);
                const targetCompanyIds = new Set(outreachProspects.map(r => String(r.company_id || '')));
                const targetContactIds = contacts.filter(c => c.company_id && targetCompanyIds.has(c.company_id) && Boolean(c.email)).map(c => c.id);
                setSelected(targetContactIds);
              }}
              className="rounded-lg border border-amber-300 bg-amber-100/80 px-2.5 py-1 text-xs font-bold text-amber-900 hover:bg-amber-200 transition cursor-pointer"
            >
              表示中の全社を一括選択 ({outreachProspects.length}社)
            </button>
            <button
              type="button"
              onClick={() => {
                setSelectedProspectIds([]);
                setSelected([]);
              }}
              className="rounded-lg border border-slate-200 bg-white px-2.5 py-1 text-xs text-slate-600 hover:bg-slate-50 cursor-pointer"
            >
              選択解除
            </button>
          </div>
          <span className="text-xs text-slate-500">
            選択中: {selectedProspectIds.length}社 ({selectedContacts.length}件の連絡先)
          </span>
        </div>

        <div className="max-h-48 space-y-1 overflow-auto rounded-lg border border-amber-200/80 bg-white p-2">
          {outreachProspects.length===0?(
            <p className="text-xs text-slate-500 p-2">
              {selectedBatchId !== 'all' ? 'このバッチに該当する未送信の見込み企業がありません。' : '会社情報と関連付いた見込み企業がありません。'}
            </p>
          ):(
            outreachProspects.map(row=>{
              const company=companies[String(row.company_id||'')]||{};
              const id=String(row.id||'');
              return (
                <label key={id} className="flex items-center gap-2 rounded px-2 py-1.5 text-xs text-slate-800 hover:bg-slate-50 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={selectedProspectIds.includes(id)}
                    onChange={()=>{
                      setSelectedProspectIds(current=>current.includes(id)?current.filter(x=>x!==id):[...current,id]);
                      setSelected([]);
                      setPreview(false);
                    }}
                  />
                  <span className="min-w-0 flex-1 truncate font-medium">{String(company.company_name||company.name||'会社名未設定')}</span>
                  {Boolean(row.email) && <span className="text-[11px] text-slate-500 font-mono">{String(row.email)}</span>}
                  <span className="text-xs text-slate-400">{String(row.status||'未設定')}</span>
                </label>
              );
            })
          )}
        </div>

        <div className="rounded-lg border border-amber-300 bg-amber-100/40 p-2.5">
          <label className="flex items-start gap-2 cursor-pointer">
            <input
              type="checkbox"
              checked={appendOptOutNotice}
              onChange={e => setAppendOptOutNotice(e.target.checked)}
              className="mt-0.5 rounded text-purple-600 accent-purple-600"
            />
            <div className="text-xs">
              <span className="font-bold text-slate-800">特定電子メール法に基づく送信者表記・配信停止案内を自動挿入</span>
              <details className="mt-1 text-[11px] text-slate-600">
                <summary className="cursor-pointer font-medium text-slate-700 hover:text-slate-900 select-none">詳細・自動除外ルールを見る</summary>
                <p className="mt-1">
                  事業者名（有限会社MST）および配信停止の案内をメール末尾に付加します。配信停止済みの企業は自動的に除外されています。
                </p>
              </details>
            </div>
          </label>
        </div>
      </section>}

      <div className="rounded-xl border border-slate-200 bg-slate-50 p-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <div className="font-bold text-slate-800 text-xs">送信対象リスト</div>
            <div className="text-xs text-slate-500 tabular-nums">
              {loading
                ? '送信対象を読み込み中…'
                : `${audienceMode==='crm'&&selectedSegment?`「${selectedSegment.name}」の条件から抽出：`:'条件に合う宛先：'}${eligible.length}件・選択中 ${selectedContacts.length}件`}
            </div>
          </div>
          {!loading && (eligible.length > 0 || segmentId !== 'all' || recipientEntityFilter !== 'all' || recipientSearch.trim() !== '') && (
            <div className="flex flex-wrap items-center gap-2">
              <div className="relative">
                <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2" />
                <input
                  type="text"
                  value={recipientSearch}
                  onChange={(e) => setRecipientSearch(e.target.value)}
                  placeholder="会社名・担当者名・メール検索..."
                  className="rounded-lg border border-slate-200 bg-white pl-7 pr-2.5 py-1.5 text-xs text-slate-800 shadow-2xs focus:outline-none focus:border-purple-500"
                />
              </div>
              <div className="flex items-center gap-1.5">
                <Filter className="w-3.5 h-3.5 text-purple-600 shrink-0" />
                <select
                  aria-label="会社名・担当者名で絞り込み"
                  value={recipientEntityFilter}
                  onChange={(e) => setRecipientEntityFilter(e.target.value)}
                  className="rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs text-slate-800 shadow-2xs focus:outline-none focus:border-purple-500 max-w-[240px]"
                >
                  <option value="all">すべての会社・担当者</option>
                  {recipientEntityOptions.map((opt) => (
                    <option key={opt.value} value={opt.value}>{opt.label}</option>
                  ))}
                </select>
              </div>
              {(segmentId !== 'all' || recipientEntityFilter !== 'all' || recipientSearch.trim() !== '') && (
                <button
                  type="button"
                  onClick={() => {
                    setSegmentId('all');
                    setRecipientEntityFilter('all');
                    setRecipientSearch('');
                  }}
                  className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-semibold text-slate-600 hover:bg-slate-50 shadow-2xs cursor-pointer"
                >
                  <X className="w-3 h-3" />
                  <span>絞り込み解除</span>
                </button>
              )}
              {eligible.length > 0 && (
                <>
                  <button type="button" onClick={selectAll} className="rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50 shadow-2xs cursor-pointer">すべて選択</button>
                  <button type="button" onClick={clearSelected} className="rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50 shadow-2xs cursor-pointer">選択解除</button>
                </>
              )}
            </div>
          )}
        </div>
        <div className="mt-3 max-h-52 space-y-1 overflow-auto rounded-lg border border-slate-200 bg-white p-2">
          {loading ? (
            <ListSkeleton rows={3} />
          ) : eligible.length===0 ? (
            <p className="text-xs text-slate-500 p-2">{audienceMode==='prospect_outreach'?'選択した企業にメールアドレス付きの連絡先が登録されていません。連絡先を登録して会社に紐づけてください。':'対象となる連絡先がありません。LINEは有効な友だちかつ配信同意済みの連絡先だけ表示されます。'}</p>
          ) : eligible.map(contact=><label key={contact.id} className="flex cursor-pointer items-center gap-2 rounded px-2 py-1.5 text-xs text-slate-800 hover:bg-purple-50/50">
            <input type="checkbox" checked={selected.includes(contact.id)} onChange={()=>toggle(contact.id)} className="accent-purple-600" />
            <span className="min-w-0 flex-1 truncate font-medium">{contact.full_name||'名前未設定'}</span>
            <span className="max-w-56 truncate text-xs text-slate-500">{channel==='email'?contact.email:contact.line_user_id}</span>
          </label>)}
        </div>
      </div>

      {channel==='email'&&<label className="block text-xs font-bold text-slate-700">メール文例ストック（任意）<select value={selectedEmailTemplateId} onChange={e=>{const id=e.target.value;setSelectedEmailTemplateId(id);const item=emailTemplates.find(x=>x.id===id);if(item){setSubject(item.subject||'');setBody(item.body_text||'')}}} className="mt-1 block w-full rounded-xl border border-slate-200 bg-white p-2 text-xs text-slate-800 shadow-2xs"><option value="">文例を選択（未選択なら自由入力）</option>{emailTemplates.filter(item=>item.channel==='email').map(item=><option key={item.id} value={item.id}>{item.name?.trim() || item.subject?.trim() || item.template_key || 'メール文例'}</option>)}</select></label>}
      {channel==='email'&&<label className="block text-xs font-bold text-slate-700">メール件名<input value={subject} onChange={e=>setSubject(e.target.value)} maxLength={200} className="mt-1 block w-full rounded-xl border border-slate-200 bg-white p-2 text-xs text-slate-800 shadow-2xs" /><PlaceholderAssist text={subject} onInsert={(token)=>setSubject(current=>current+token)} /></label>}
      {channel==='line'&&<label className="block text-xs font-bold text-slate-700">LINEメッセージ形式<select value={lineContentType} onChange={e=>{setLineContentType(e.target.value as 'text'|'image'|'flex'|'video');setSelectedLineTemplateId('');setPreview(false)}} className="mt-1 block w-full rounded-xl border border-slate-200 bg-white p-2 text-xs text-slate-800 shadow-2xs"><option value="text">テキスト</option><option value="image">画像</option><option value="flex">Flex</option><option value="video">動画（MP4）</option></select></label>}
      {channel==='line'&&<label className="block text-xs font-bold text-slate-700">LINE文例・素材ストック<select value={selectedLineTemplateId} onChange={e=>{const id=e.target.value;setSelectedLineTemplateId(id);const item=lineTemplates.find(x=>x.id===id);if(!item)return;const payload=item.payload||{};setBody(item.reply_type==='text'?String(payload.text||''):'');setVideoUrl(String(payload.originalContentUrl||''));setVideoPreviewUrl(String(payload.previewImageUrl||''));setLineAltText(String(payload.altText||''));setLineFlexJson(payload.contents?JSON.stringify(payload.contents,null,2):'')}} className="mt-1 block w-full rounded-xl border border-slate-200 bg-white p-2 text-xs text-slate-800 shadow-2xs"><option value="">文例・素材を選択</option>{lineTemplates.filter(item=>item.reply_type===lineContentType).map(item=><option key={item.id} value={item.id}>{item.name}</option>)}</select></label>}
      {(channel==='email'||lineContentType==='text')&&<label className="block text-xs font-bold text-slate-700">{channel==='email'?'メール本文':'配信本文'}<textarea value={body} onChange={e=>setBody(e.target.value)} maxLength={channel==='line'?5000:10000} rows={6} className="mt-1 block w-full rounded-xl border border-slate-200 bg-white p-3 text-xs text-slate-800 leading-relaxed font-sans shadow-2xs" /><PlaceholderAssist text={body} onInsert={(token)=>setBody(current=>current+token)} />{channel==='email'&&<span className="mt-1 block text-xs text-slate-500">動画は公開リンクを本文に貼り付けて送信できます。</span>}</label>}
      {channel==='line'&&lineContentType==='flex'&&selectedLineTemplate&&<div className="mt-2"><LineMessagePreview type="flex" title={lineAltText||selectedLineTemplate.name} payload={selectedLineTemplate.payload||{altText:lineAltText,contents:lineFlexJson}} /></div>}
      {channel==='line'&&lineContentType==='image'&&selectedLineTemplate&&<div className="rounded-xl border border-slate-200 bg-white p-3"><img src={String(selectedLineTemplate.payload.originalContentUrl||'')} alt="LINE画像テンプレート" className="max-h-60 rounded object-contain mx-auto"/><p className="mt-2 text-center text-xs text-slate-600 font-medium">{selectedLineTemplate.name}</p></div>}
      {channel==='line'&&lineContentType==='video'&&selectedLineTemplate&&<div className="rounded-xl border border-slate-200 bg-white p-3"><video src={videoUrl} poster={videoPreviewUrl} controls className="max-h-60 rounded mx-auto"/><p className="mt-2 text-center text-xs text-slate-600 font-medium">テンプレート管理でアップロードしたLINE動画を使用します。</p></div>}
      {channel==='email'&&(
        <EmailAttachmentsPicker
          attachments={attachments}
          onChange={setAttachments}
          onUploadingChange={setUploadingAttachments}
        />
      )}
      <label className="block text-xs font-bold text-slate-700">{audienceMode==='prospect_outreach'?'送信根拠・連絡先の取得元':'配信同意・送信根拠'}<input value={consentBasis} onChange={e=>setConsentBasis(e.target.value)} placeholder="例：配信登録フォームで同意取得済み" className="mt-1 block w-full rounded-xl border border-slate-200 bg-white p-2 text-xs text-slate-800 shadow-2xs" /></label>

      {!preview ? (
        <button type="button" disabled={uploadingAttachments} onClick={()=>setPreview(true)} className="rounded-xl bg-purple-600 px-5 py-2.5 text-xs font-bold text-white hover:bg-purple-700 transition shadow-xs cursor-pointer disabled:opacity-50">
          {uploadingAttachments?'添付アップロード中…':'配信プレビューを確認'}
        </button>
      ) : (
        <div className="space-y-3 rounded-2xl border-2 border-slate-300 bg-white p-5 shadow-sm">
          <div className="flex items-center justify-between border-b border-slate-200 pb-2">
            <h3 className="font-bold text-slate-900 text-sm">送信前の最終確認（対象リスト・人数・文面）</h3>
            <span className="text-xs text-slate-500 tabular-nums">{channel==='email'?'メール':'LINE'} · 選択中 {selectedContacts.length}名</span>
          </div>
          <div className="grid gap-3 sm:grid-cols-3 rounded-xl border border-slate-200 bg-slate-50 p-3 text-xs">
            <div>
              <div className="text-[11px] font-semibold text-slate-500">対象リスト名</div>
              <div className="mt-0.5 font-bold text-slate-900">
                {audienceMode === 'prospect_outreach'
                  ? '見込み企業への営業メール（AI調査対象）'
                  : selectedSegment
                    ? selectedSegment.name
                    : '全連絡先'}
              </div>
            </div>
            <div>
              <div className="text-[11px] font-semibold text-slate-500">送信人数</div>
              <div className="mt-0.5 font-bold text-purple-700 tabular-nums">
                {selectedContacts.length}名
                <span className="ml-1.5 text-[11px] font-normal text-slate-500">
                  （抽出 {eligible.length}名中）
                </span>
              </div>
            </div>
            <div>
              <div className="text-[11px] font-semibold text-slate-500">チャネル・除外条件</div>
              <div className="mt-0.5 font-medium text-slate-800">
                {channel === 'email' ? 'メール（未登録は除外済み）' : 'LINE（未連携・未同意は除外済み）'}
              </div>
            </div>
          </div>
          <p className="text-xs text-slate-500">{selectedContacts.length?`送信先例：${selectedContacts.slice(0,5).map(x=>x.full_name||x.email||x.line_user_id).join('、')}${selectedContacts.length>5?' ほか':''}`:'宛先未選択のため、差し込み例（ご担当者・貴社）で表示しています。'}</p>
          <div className="text-[11px] font-bold text-slate-600">送信文面</div>
          {channel==='email' && (
            <div className="rounded-xl border border-slate-300 bg-white shadow-2xs overflow-hidden">
              <div className="bg-slate-50 p-3 border-b border-slate-200 space-y-2">
                <p className="text-sm font-bold text-slate-900">件名: {fillForContact(subject,previewContact)}</p>
                {attachments.length > 0 && (
                  <div className="flex flex-wrap items-center gap-1.5 text-xs">
                    <Paperclip className="w-3.5 h-3.5 text-purple-600 shrink-0" />
                    <span className="font-semibold text-slate-700">添付:</span>
                    {attachments.map((att) => (
                      <span key={att.id} className="inline-flex items-center gap-1 rounded-md border border-purple-200 bg-white px-2 py-0.5 text-[11px] font-semibold text-slate-800">
                        <FileText className="w-3 h-3 text-purple-600" />
                        <span>{att.filename}</span>
                        <span className="text-[10px] text-slate-400">{formatAttachmentSize(att.size)}</span>
                      </span>
                    ))}
                  </div>
                )}
              </div>
              <p className="whitespace-pre-wrap p-4 text-xs font-sans leading-relaxed text-slate-900">{fillForContact(body + (channel==='email' && audienceMode==='prospect_outreach' && appendOptOutNotice ? OPT_OUT_FOOTER : ''), previewContact)}</p>
            </div>
          )}
          {channel==='line' && (
            <LineMessagePreview
              type={lineContentType}
              payload={lineContentType==='text'?{text:fillForContact(body,previewContact)}:lineContentType==='image'?fillLinePayload(selectedLineTemplate?.payload||{},previewContact):lineContentType==='video'?{originalContentUrl:videoUrl,previewImageUrl:videoPreviewUrl,altText:lineAltText}:fillLinePayload(selectedLineTemplate?.payload||{altText:lineAltText,contents:lineFlexJson},previewContact)}
              title="一斉配信プレビュー"
            />
          )}
          <div className="space-y-2 pt-2">
            {!selectedContacts.length && (
              <p className="text-xs text-amber-700">※ 上の送信対象リストから宛先を1件以上選択すると配信を実行できます。</p>
            )}
            <div className="flex items-center justify-between">
              <button type="button" onClick={()=>setPreview(false)} className="rounded-xl border border-slate-300 bg-white px-4 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50 cursor-pointer">
                ← 閉じて編集に戻る
              </button>
              <button type="button" disabled={busy||uploadingAttachments||!selectedContacts.length} onClick={()=>void send()} className="rounded-xl bg-emerald-600 px-6 py-2.5 text-xs font-bold text-white hover:bg-emerald-700 disabled:opacity-50 shadow-xs cursor-pointer">
                {busy?'配信中…':uploadingAttachments?'添付アップロード中…':selectedContacts.length?'この内容で配信を実行する':'宛先を選択してください'}
              </button>
            </div>
          </div>
        </div>
      )}
    </section>

    <section className="rounded-2xl border border-slate-200 bg-white p-5 shadow-xs">
      <div className="flex items-center justify-between border-b border-slate-200 pb-3">
        <h3 className="font-bold text-slate-800 text-sm">一斉配信履歴</h3>
        <button onClick={()=>void refreshRuns()} className="rounded-lg border border-slate-200 bg-white px-3 py-1 text-xs font-medium text-slate-700 hover:bg-slate-50 cursor-pointer shadow-2xs">
          更新
        </button>
      </div>
      <div className="mt-3 divide-y divide-slate-100">
        {loading ? (
          <ListSkeleton rows={3} />
        ) : runs.length===0 ? (
          <p className="py-4 text-xs text-slate-500">配信履歴はありません。</p>
        ) : (
          runs.map(run=><div key={run.id} className="flex flex-wrap justify-between items-center gap-2 py-3 text-xs"><div><div className="font-bold text-slate-800">{run.name}</div><div className="text-slate-500">{new Date(run.created_at).toLocaleString()} ・ {run.channel==='email'?'メール':'LINE'}</div></div><div className="text-right"><div><span className={`inline-block rounded-full px-2 py-0.5 text-[10px] font-bold ${run.status==='sent'?'bg-emerald-50 text-emerald-700 border border-emerald-200':run.status==='failed'?'bg-rose-50 text-rose-700 border border-rose-200':'bg-amber-50 text-amber-700 border border-amber-200'}`}>{run.status==='sent'?'完了':run.status==='partial'?'一部失敗':run.status==='failed'?'失敗':'配信中'}</span></div><div className="text-slate-500 mt-1 tabular-nums">{run.sent_count}/{run.total_count}件 成功 (失敗 {run.failed_count}件)</div></div></div>)
        )}
      </div>
      <p className="mt-2 text-[11px] text-slate-400">個々の宛先・送信エラーは「送信管理・履歴」から確認できます。</p>
    </section>
  </div>;
};
