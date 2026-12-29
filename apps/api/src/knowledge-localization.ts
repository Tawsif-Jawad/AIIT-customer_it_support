import { createHash } from 'node:crypto';
import type { KnowledgeArticle } from '../../../packages/shared/src/index.ts';

// Translations apply only to the exact approved seed version.
const bangla = new Map([
  ['b2f497d9341508df2cb433f5d80dec44c8eddebd12de41baabba06e223473d6f', {
    title: 'অফিসের মেইলের জন্য Outlook সেটআপ করুন',
    content: '১. Outlook-এ File > Account Settings > Manage Profiles খুলুন।\n২. Manual setup or additional server types > POP or IMAP বেছে নিন।\n৩. অফিসের পুরো ইমেইল ঠিকানা ও যোগদানের সময় দেওয়া যাচাইকৃত মেইল সার্ভারের নাম লিখুন।\n৪. More Settings > Advanced-এ Incoming Server (IMAP) এর জন্য SSL/TLS ও পোর্ট 993, আর Outgoing Server (SMTP) এর জন্য STARTTLS ও পোর্ট 587 দিন।\n৫. সার্টিফিকেট যাচাই বন্ধ করবেন না।',
  }],
  ['400c1a15fe58a6250e8d2a68e7b54db4c30675b84e3c2cf5251d7c2dc860d385', {
    title: 'অফিসের Wi-Fi বা DNS সংযোগে সমস্যা হলে',
    content: '১. আপনার বিভাগের নির্ধারিত 802.1X Wi-Fi নেটওয়ার্কে যুক্ত আছেন কি না দেখুন।\n২. DNS ক্যাশ মুছুন। Windows-এ ipconfig /flushdns এবং macOS-এ sudo dscacheutil -flushcache চালান।\n৩. কম্পিউটারের AD সার্টিফিকেটের মেয়াদ আছে কি না দেখুন।\n৪. প্যাকেট লস ২% এর বেশি থাকলে, ফ্লোর ও ডেস্ক নম্বরসহ নেটওয়ার্ক সাপোর্টকে জানান।',
  }],
  ['615891c3ffb15bd1223127d50937ab7ebb6ee10b1b9a37cec9781f46e3d0b8e8', {
    title: 'অফিসের সরঞ্জাম গ্রহণ ও ফেরত দেওয়ার নিয়ম',
    content: 'অফিসের ল্যাপটপ, মনিটর ও নিরাপত্তা চাবি অ্যাসেট ট্যাগ ও সিরিয়াল নম্বর দিয়ে নথিভুক্ত করা হয়। সরঞ্জাম পেলে সেটি দেখে নিন এবং ২৪ ঘণ্টার মধ্যে My Equipment থেকে প্রাপ্তি নিশ্চিত করুন। চাকরি ছাড়ার সময় বা সরঞ্জাম বদলালে, দুই পক্ষের স্বাক্ষরসহ আইটি সাপোর্ট ফেরতের তথ্য নথিভুক্ত করবে।',
  }],
]);

export function localizeKnowledgeArticle(article: KnowledgeArticle): KnowledgeArticle {
  const version = createHash('sha256').update(JSON.stringify([article.title, article.content])).digest('hex');
  const translation = bangla.get(version);
  return translation ? { ...article, ...translation } : article;
}
