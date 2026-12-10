import type { AppLanguage } from './types.ts';

export const TRANSLATIONS = {
  bn: {
    appName: 'ভোটার লিস্ট প্রিমিয়াম সার্চ',
    appShort: 'ভোটার সার্চ',
    authorizedRoll: 'অনুমোদিত ভোটার তালিকা অনুসন্ধান ব্যবস্থা',
    nav: {
      dashboard: 'ড্যাশবোর্ড',
      search: 'উন্নত অনুসন্ধান',
      results: 'অনুসন্ধানের ফলাফল',
      bookmarks: 'বুকমার্ক',
      history: 'সার্চ হিস্ট্রি',
      data: 'ডেটা ও OCR',
      users: 'ব্যবহারকারী',
      audit: 'নিরাপত্তা লগ',
      offline: 'অফলাইন স্ট্যাটাস',
      profile: 'প্রোফাইল',
      settings: 'সেটিংস',
    },
    auth: {
      signInTitle: 'অনুমোদিত লগইন',
      signInSubtitle: 'আইনানুগভাবে অনুমোদিত ভোটার তালিকা অনুসন্ধানের জন্য প্রবেশ করুন',
      claimAdminTitle: 'প্রথমবার অ্যাডমিন অ্যাকাউন্ট সেটআপ',
      claimAdminSubtitle: 'নিরাপদ ইউজারনেম ও পাসওয়ার্ড দিয়ে সিস্টেম অ্যাডমিন অ্যাকাউন্ট তৈরি করুন',
      usernameOrEmail: 'ইউজারনেম বা ইমেইল',
      username: 'ইউজারনেম',
      email: 'ইমেইল',
      displayName: 'পূর্ণ নাম',
      password: 'পাসওয়ার্ড (কমপক্ষে ৮ অক্ষর)',
      loginBtn: 'সাইন ইন করুন',
      claimBtn: 'অ্যাডমিন অ্যাকাউন্ট তৈরি ও প্রবেশ করুন',
      googleBtn: 'Google অ্যাকাউন্ট দিয়ে সাইন ইন',
      forgotBtn: 'পাসওয়ার্ড ভুলে গেছেন?',
      resetTitle: 'পাসওয়ার্ড রিসেট অনুরোধ',
      resetSubmit: 'রিসেট অনুরোধ পাঠান',
      backToLogin: 'লগইনে ফিরে যান',
      logout: 'লগআউট',
    },
    dashboard: {
      title: 'প্রশাসনিক ও অনুসন্ধান ড্যাশবোর্ড',
      totalRecords: 'মোট অনুমোদিত ভোটার',
      totalAreas: 'মোট এলাকা',
      totalWards: 'মোট ওয়ার্ড',
      pendingOcr: 'যাচাই বাকি (OCR)',
      genderChart: 'লিঙ্গভিত্তিক ভোটার বিন্যাস',
      wardChart: 'এলাকা / ওয়ার্ডভিত্তিক পরিসংখ্যান',
      recentSearches: 'সাম্প্রতিক অনুসন্ধান',
      recentRecords: 'সর্বশেষ দেখা/হালনাগাদ রেকর্ড',
      importStatus: 'ডেটা ইমপোর্ট অবস্থা',
      offlineStatus: 'অফলাইন ডেটাবেস অবস্থা',
      lastSync: 'সর্বশেষ সিঙ্ক',
      neverSynced: 'এখনো সিঙ্ক হয়নি',
      quickSearch: 'নতুন অনুসন্ধান শুরু করুন',
    },
    search: {
      panelTitle: 'ভোটার অনুসন্ধান ও ফিল্টার',
      foundCount: 'পাওয়া গেছে',
      ofTotal: 'মোট',
      clearFilters: 'ফিল্টার মুছুন',
      searchBtn: 'অনুসন্ধান করুন',
      selectArea: 'এলাকা নির্বাচন',
      allAreas: 'সব এলাকা',
      selectGender: 'লিঙ্গ নির্বাচন',
      allGenders: 'সব লিঙ্গ',
      male: 'পুরুষ',
      female: 'মহিলা',
      other: 'অন্যান্য',
      voterName: 'ভোটারের নাম (বাংলা/ইংরেজি)',
      voterNamePh: 'নাম লিখুন',
      houseAddress: 'ঠিকানা / বাড়ি',
      houseAddressPh: 'বাড়ির নাম বা ঠিকানা লিখুন',
      fatherName: 'পিতার নাম',
      fatherNamePh: 'পিতার নাম লিখুন',
      motherName: 'মাতার নাম',
      motherNamePh: 'মাতার নাম লিখুন',
      dob: 'জন্ম তারিখ',
      dobPh: 'দিন/মাস/সাল',
      parentsStatus: 'বাবা-মা (জীবিত/মৃত)',
      parentsAll: 'সবাই (জীবিত ও মৃত)',
      bothAlive: 'উভয় জীবিত',
      fatherDeceased: 'পিতা মৃত',
      motherDeceased: 'মাতা মৃত',
      bothDeceased: 'উভয় মৃত',
      voterNo: 'ভোটার নং',
      voterNoPh: 'ভোটার নম্বর লিখুন',
      serialNo: 'সিরিয়াল নং',
      serialNoPh: 'সিরিয়াল নম্বর লিখুন',
      district: 'জেলা',
      upazila: 'উপজেলা / থানা',
      union: 'ইউনিয়ন / পৌরসভা',
      ward: 'ওয়ার্ড নং',
      matchMode: 'ম্যাচিং মোড',
      partialMatch: 'আংশিক মিল (Partial)',
      exactMatch: 'সঠিক মিল (Exact)',
      perPage: 'প্রতি পৃষ্ঠায়',
      perPageUnit: 'টি',
      page: 'পৃষ্ঠা',
      privacyMask: 'সংবেদনশীল তথ্য মাস্ক',
      exportExcel: 'এক্সেল (.xlsx) ডাউনলোড',
      printList: 'তালিকা প্রিন্ট করুন',
      offlineModeNote: 'অফলাইন মোড: অনুমোদিত লোকাল ভল্ট থেকে অনুসন্ধান চলছে',
    },
    detail: {
      voterNo: 'ভোটার নং',
      copy: 'কপি',
      copied: 'কপি হয়েছে',
      fatherName: 'পিতার নাম',
      motherName: 'মাতার নাম',
      dob: 'জন্ম তারিখ',
      ageIdentity: 'বয়স ও পরিচয়',
      occupation: 'পেশা',
      address: 'ঠিকানা',
      adminArea: 'প্রশাসনিক এলাকা',
      close: 'বন্ধ করুন',
      printSlip: 'ভোটার স্লিপ প্রিন্ট',
      editRecord: 'তথ্য সংশোধন করুন',
      saveChanges: 'সংশোধন সংরক্ষণ',
      bookmarkNote: 'ব্যক্তিগত নোট লিখুন',
      saveBookmark: 'বুকমার্ক সংরক্ষণ',
    },
    common: {
      online: 'অনলাইন',
      offline: 'অফলাইন',
      syncNow: 'সিঙ্ক করুন',
      loading: 'লোড হচ্ছে...',
      noData: 'কোনো তথ্য পাওয়া যায়নি',
      save: 'সংরক্ষণ',
      cancel: 'বাতিল',
      delete: 'মুছুন',
      edit: 'সম্পাদনা',
      verify: 'যাচাই করুন',
      serial: 'সিরিয়াল',
    },
  },
  en: {
    appName: 'Voter List Premium Search',
    appShort: 'VoterSearch',
    authorizedRoll: 'Authorized Electoral Roll Search Platform',
    nav: {
      dashboard: 'Dashboard',
      search: 'Advanced Search',
      results: 'Search Results',
      bookmarks: 'Bookmarks',
      history: 'Search History',
      data: 'Data & PDF OCR',
      users: 'User Management',
      audit: 'Audit Logs',
      offline: 'Offline Status',
      profile: 'Profile',
      settings: 'Settings',
    },
    auth: {
      signInTitle: 'Authorized Sign In',
      signInSubtitle: 'Sign in to search lawfully authorized voter-list records',
      claimAdminTitle: 'First-Run Admin Setup',
      claimAdminSubtitle: 'Claim your system administrator username and password',
      usernameOrEmail: 'Username or Email',
      username: 'Username',
      email: 'Email',
      displayName: 'Full Name',
      password: 'Password (min 8 chars)',
      loginBtn: 'Sign In',
      claimBtn: 'Claim Admin Account',
      googleBtn: 'Continue with Google',
      forgotBtn: 'Forgot password?',
      resetTitle: 'Password Reset Request',
      resetSubmit: 'Submit Reset Request',
      backToLogin: 'Back to Sign In',
      logout: 'Sign Out',
    },
    dashboard: {
      title: 'Operations & Search Dashboard',
      totalRecords: 'Authorized Records',
      totalAreas: 'Total Areas',
      totalWards: 'Total Wards',
      pendingOcr: 'Pending OCR Review',
      genderChart: 'Gender Distribution',
      wardChart: 'Records by Area & Ward',
      recentSearches: 'Recent Searches',
      recentRecords: 'Recently Accessed / Updated',
      importStatus: 'Data Import Status',
      offlineStatus: 'Offline Vault Status',
      lastSync: 'Last Synchronized',
      neverSynced: 'Not synced yet',
      quickSearch: 'Open Advanced Search',
    },
    search: {
      panelTitle: 'Voter Search & Filters',
      foundCount: 'Found',
      ofTotal: 'Total',
      clearFilters: 'Clear Filters',
      searchBtn: 'Search Records',
      selectArea: 'Select Area',
      allAreas: 'All Areas',
      selectGender: 'Select Gender',
      allGenders: 'All Genders',
      male: 'Male',
      female: 'Female',
      other: 'Other',
      voterName: 'Voter Name (Bangla / English)',
      voterNamePh: 'Enter voter name',
      houseAddress: 'House / Address',
      houseAddressPh: 'Enter house or address',
      fatherName: "Father's Name",
      fatherNamePh: "Enter father's name",
      motherName: "Mother's Name",
      motherNamePh: "Enter mother's name",
      dob: 'Date of Birth',
      dobPh: 'DD/MM/YYYY',
      parentsStatus: 'Parents (Alive / Deceased)',
      parentsAll: 'All (Alive & Deceased)',
      bothAlive: 'Both Alive',
      fatherDeceased: 'Father Deceased',
      motherDeceased: 'Mother Deceased',
      bothDeceased: 'Both Deceased',
      voterNo: 'Voter No',
      voterNoPh: 'Enter voter number',
      serialNo: 'Serial No',
      serialNoPh: 'Enter serial number',
      district: 'District',
      upazila: 'Upazila',
      union: 'Union / Municipality',
      ward: 'Ward No',
      matchMode: 'Match Mode',
      partialMatch: 'Partial Match',
      exactMatch: 'Exact Match',
      perPage: 'Per page',
      perPageUnit: '',
      page: 'Page',
      privacyMask: 'Mask Sensitive Info',
      exportExcel: 'Export Excel (.xlsx)',
      printList: 'Print List',
      offlineModeNote: 'Offline Mode: Searching encrypted local vault',
    },
    detail: {
      voterNo: 'Voter No',
      copy: 'Copy',
      copied: 'Copied',
      fatherName: "Father's Name",
      motherName: "Mother's Name",
      dob: 'Date of Birth',
      ageIdentity: 'Age & Status',
      occupation: 'Occupation',
      address: 'Address',
      adminArea: 'Administrative Area',
      close: 'Close',
      printSlip: 'Print Voter Slip',
      editRecord: 'Edit & Correct Record',
      saveChanges: 'Save Changes',
      bookmarkNote: 'Personal Note',
      saveBookmark: 'Save Bookmark',
    },
    common: {
      online: 'Online',
      offline: 'Offline',
      syncNow: 'Sync Now',
      loading: 'Loading...',
      noData: 'No matching records found',
      save: 'Save',
      cancel: 'Cancel',
      delete: 'Delete',
      edit: 'Edit',
      verify: 'Verify',
      serial: 'Serial',
    },
  },
} as const;

export function getGenderLabel(gender: string, lang: AppLanguage): string {
  if (gender === 'female') return lang === 'bn' ? 'মহিলা' : 'Female';
  if (gender === 'other') return lang === 'bn' ? 'অন্যান্য' : 'Other';
  return lang === 'bn' ? 'পুরুষ' : 'Male';
}

export function getParentsStatusLabel(status: string, lang: AppLanguage): string {
  switch (status) {
    case 'father_deceased':
      return lang === 'bn' ? 'পিতা মৃত' : 'Father Deceased';
    case 'mother_deceased':
      return lang === 'bn' ? 'মাতা মৃত' : 'Mother Deceased';
    case 'both_deceased':
      return lang === 'bn' ? 'উভয় মৃত' : 'Both Deceased';
    default:
      return lang === 'bn' ? 'উভয় জীবিত' : 'Both Alive';
  }
}

export function toDisplayDigits(val: string | number, lang: AppLanguage): string {
  const s = String(val);
  if (lang !== 'bn') return s;
  const map: Record<string, string> = {
    '0': '০',
    '1': '১',
    '2': '২',
    '3': '৩',
    '4': '৪',
    '5': '৫',
    '6': '৬',
    '7': '৭',
    '8': '৮',
    '9': '৯',
  };
  return s.replace(/[0-9]/g, (d) => map[d] ?? d);
}

const BN_DIGIT_TO_EN_MAP: Record<string, string> = {
  '০': '0',
  '১': '1',
  '২': '2',
  '৩': '3',
  '৪': '4',
  '৫': '5',
  '৬': '6',
  '৭': '7',
  '৮': '8',
  '৯': '9',
};

export function normalizeDigitsToEnBrowser(input: string): string {
  return input.normalize('NFC').replace(/[০-৯]/g, (d) => BN_DIGIT_TO_EN_MAP[d] ?? d);
}

export function normalizeSearchString(input: string | null | undefined): string {
  if (!input) return '';
  return normalizeDigitsToEnBrowser(
    input
      .replace(/[\u200B\uFEFF]/g, '')
      .replace(/\u09C7\u09BE/g, '\u09CB')
      .replace(/\u09C7\u09D7/g, '\u09CC')
      .replace(/(^|\s)মো[:;](?=\s|$)/g, '$1মোঃ')
  )
    .normalize('NFC')
    .replace(/\s+/g, ' ')
    .trim()
    .toLowerCase();
}
