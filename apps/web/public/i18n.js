/* Centralized Plain-Language Terminology, Lifecycle Guide, Friendly Errors, and English/Bangla (বাংলা) Localization.
 * Note: Bangla strings marked in docs/ux-plain-language-overhaul/05_TRANSLATION_COVERAGE_REPORT.md should undergo
 * routine native office-staff review prior to production rollout.
 */
(() => {
  const STORAGE_KEY = 'aiit_lang';

  function readSavedLang() {
    try {
      return localStorage.getItem(STORAGE_KEY) === 'bn' ? 'bn' : 'en';
    } catch {
      return 'en';
    }
  }

  let currentLang = readSavedLang();

  const UI = {
    en: {
      navGroup_more: 'More',
      navGroup_support: 'Support tools',
      navGroup_devices: 'Devices & approvals',
      navGroup_reports: 'Admin & reports',
      navUpdates: 'Updates',
      healthChecking: 'Checking the support connection…',
      tryConnectionAgain: 'Try again',
      homeWelcome: 'Hi! How can we help?',
      homeWelcomeHint: 'Describe what’s happening in your own words, or pick a topic below.',
      homePrivacy: 'Keep passwords and one-time codes private.',
      compactChecking: 'AIIT is checking',
      compactWithIt: 'With IT Support',
      compactInProgress: 'IT is working on it',
      homeOneActive: '{count} active request',
      homeActive: '{count} active requests',
      homeReady: '{count} ready for you to check',
      homeAllClear: 'All clear. You have no open requests.',
      homeTopic_wifi: 'Wi-Fi & Internet',
      homePrompt_wifi: 'My Wi-Fi or internet is not working.',
      homeTopic_email: 'Email & Outlook',
      homePrompt_email: 'I’m having trouble with email or Outlook.',
      homeTopic_computer: 'Slow or full computer',
      homePrompt_computer: 'My computer is slow or running out of storage.',
      homeTopic_printer: 'Printer',
      homePrompt_printer: 'My printer isn’t working.',
      homeTopic_password: 'Can’t sign in',
      homePrompt_password: 'I can’t sign in to my work account.',
      homeTopic_equipment: 'Office equipment',
      appTitle: 'AIIT — Office IT Help & Support',
      appSubtitle: 'Simple IT help when something stops working.',
      skipToMain: 'Skip to main content',
      langLabel: 'Language',
      signOut: 'Sign Out',
      signingInCheck: 'Checking sign-in options…',
      signInHeading: 'Sign in to get IT help',
      signInSub: 'Use your office account to report a problem, check your requests, or ask for equipment.',
      devIdentityLabel: 'Test account (development mode)',
      emailLabel: 'Work Email Address',
      enterpriseSignIn: 'Sign in with Office Account ↗',
      devSignIn: 'Sign in (Test Mode) ↗',
      enterpriseNoticeReady: 'Enterprise sign-in is active. Sign in with your office email and password.',
      devNoticeReady: 'Test mode is active. Choose a test account or enter an email address to sign in.',
      signInUnavailable: 'Sign-in is temporarily unavailable.',
      safeSupportBanner: 'Office IT Support Assistant — Clear step-by-step help, with our IT Support team ready whenever you need a person.',
      syntheticBanner: 'SYNTHETIC ENVIRONMENT — FICTIONAL DATA (Safe Practice Office)',
      healthReady: 'Connected',
      healthDegraded: 'Some support features are temporarily unavailable.',
      healthDown: 'We’re having trouble connecting. Try again in a moment.',
      retryHealth: 'Retry health',
      quickGetHelp: 'Get IT Help',

      // Navigation by role
      navSectionTitle: 'MENU',
      navHome: 'Home',
      navGetHelp: 'Get IT Help',
      navMyRequests: 'My Requests',
      navSupportRequests: 'Support Requests',
      navAllRequests: 'All Support Requests',
      navMyEquipment: 'My Equipment',
      navEquipmentMgmt: 'Equipment Management',
      navCustomerEquipment: 'Assigned Equipment',
      navHelpSolutions: 'Help and Solutions',
      navNotifications: 'Notifications',
      navAskAiit: 'Ask AIIT',
      navCommonServices: 'Common Services',
      navApprovals: 'Waiting for Approval',
      navTerminal: 'Terminal & Automation',
      navReports: 'Reports & Support Targets',
      navCtoReview: 'CTO Review & Critical Issues',
      navActivityHistory: 'Activity History & System Status',
      navProfile: 'My Profile',

      // Role names
      role_EMPLOYEE: 'Employee',
      role_CUSTOMER: 'Customer',
      role_IT_ADMIN: 'IT Support Specialist',
      role_CTO: 'Chief Technology Officer (CTO)',
      role_SYSTEM_SERVICE: 'Automated Support Service',

      // Greetings
      empGreeting: 'How can we help you today?',
      empSub: "Tell us your IT problem. We'll help you solve it.",
      custGreeting: 'How can we help you today?',
      custSub: "Tell us what isn't working. Our support team will help you get back on track.",
      itGreeting: 'Support Overview',
      itSub: 'See who needs help first, review what AIIT checked, and resolve requests clearly.',
      ctoGreeting: 'Executive Support Overview',
      ctoSub: 'Monitor critical office issues, delayed requests, approvals, and division performance.',

      // Quick Help Box on Employee/Customer Home
      quickBoxTitle: 'Describe your problem in your own words',
      quickBoxHint: 'Example: "My Wi-Fi keeps disconnecting", "I cannot print on the 2nd floor", or "I need a laptop charger". Never include your password.',
      quickBoxPlaceholder: 'Tell me what’s not working…',
      quickBoxBtn: 'Review request',
      shortcutsTitle: 'Or choose a common topic',
      needAttentionTitle: 'Needs Your Reply',
      needAttentionEmpty: 'Nothing is waiting on you right now.',
      inProgressTitle: 'Being Handled Now',
      inProgressEmpty: 'You have no open requests being worked on.',
      recentlySolvedTitle: 'Recently Solved',
      recentlySolvedEmpty: 'Solved requests will appear here so you can review past fixes anytime.',
      myEquipmentSummaryTitle: 'My Assigned Equipment',
      myEquipmentSummaryEmpty: 'No office equipment is currently listed under your name.',
      viewAllRequests: 'See all my requests',
      viewMyEquipment: 'Manage my equipment',

      // 10 Common Shortcuts
      sc_internet: 'Internet Problem',
      sc_internet_desc: 'Websites will not open or connection is slow',
      sc_wifi: 'Wi-Fi Problem',
      sc_wifi_desc: 'Cannot connect to office Wi-Fi',
      sc_email: 'Email Problem',
      sc_email_desc: 'Outlook cannot send or receive mail',
      sc_computer: 'Computer Problem',
      sc_computer_desc: 'Laptop or desktop is frozen, slow, or damaged',
      sc_printer: 'Printer Problem',
      sc_printer_desc: 'Printer is offline or print jobs are stuck',
      sc_password: 'Password Problem',
      sc_password_desc: 'Account locked or need access help',
      sc_software: 'Software Problem',
      sc_software_desc: 'An office app is crashing or needs setup',
      sc_req_equip: 'Request Equipment',
      sc_req_equip_desc: 'Ask for a laptop, monitor, dock, or accessory',
      sc_ret_equip: 'Return Equipment',
      sc_ret_equip_desc: 'Return unused or replacement equipment',
      sc_other: 'Other Problems',
      sc_other_desc: 'Ask for help with anything else',

      // Create Request Form
      createHeading: 'Get IT Help',
      createSub: 'Fill in a few simple details below. AIIT will check if there is an instant fix, or connect you with IT Support.',
      catLabel: 'What kind of help do you need?',
      titleLabel: 'Short summary of the problem',
      titlePlaceholder: 'For example: Cannot connect to office Wi-Fi on 3rd floor',
      urgencyLabel: 'How much is this affecting your work?',
      urg_LOW: 'Low — I have a question or minor issue, and I can still work',
      urg_MEDIUM: 'Normal — Something is not working properly for me',
      urg_HIGH: 'Urgent — I cannot do my work or several people are affected',
      urg_CRITICAL: 'Critical — Our whole department or office cannot work',
      descLabel: 'Tell us what happened',
      descHint: 'Share what you were doing and any message you saw on screen. For your safety, never enter passwords or one-time codes.',
      descPlaceholder: 'Describe the problem in everyday words…',
      submitBtn: 'Send Request & Get Help',
      submittingBtn: 'Sending your request…',

      // Urgency badges
      sev_LOW: 'Low Urgency',
      sev_MEDIUM: 'Normal',
      sev_HIGH: 'Urgent',
      sev_CRITICAL: 'Critical Office Issue',

      // Requests & Lifecycle
      requestsListHeadingEmp: 'My Support Requests',
      requestsListHeadingIt: 'Support Requests',
      searchPlaceholderEmp: 'Search your requests…',
      searchPlaceholderIt: 'Search by request number, person, or problem…',
      allStatuses: 'All Request Stages',
      allPriorities: 'All Urgency Levels',
      assignedToMe: 'Assigned to me',
      filterRefresh: 'Update List',
      selectRequestPrompt: 'Select a request on the left to see its current progress, solution steps, and messages.',
      noRequestsMatch: 'No support requests match your current filter.',
      requestNumberLabel: 'Request Number',
      whoNeedsHelp: 'Who needs help',
      problemTypeLabel: 'Problem Type',
      urgencyHeader: 'Urgency',
      waitingTimeLabel: 'Waiting time',
      handledByLabel: 'Handled by',
      whatHappening: 'What is happening',
      whoResponsible: 'Who is handling this',
      yourActionNeeded: 'What you need to do',
      whatNext: 'What happens next',
      aiHelpTitle: 'Suggested Solution Steps',
      aiTriedTitle: 'What AIIT Checked',
      itNextStepTitle: 'Recommended Next Step for IT Support',
      approvalNeededBadge: 'Approval Required',
      noApprovalNeededBadge: 'No Approval Needed',
      techDetailsToggle: 'Technical & Diagnostic Details (IT / CTO)',
      historyHeading: 'Progress Timeline',
      conversationHeading: 'Messages & Updates',
      addMessageLabel: 'Send a message or update',
      addMessagePlaceholder: 'Write a reply, share what happened, or ask a question…',
      sendMessageBtn: 'Send Message',
      attachmentsHeading: 'Attached Files & Screenshots',
      uploadAttachmentBtn: 'Attach File',
      noAttachments: 'No files attached yet.',

      // Clear User Response Buttons
      btnYesSolved: 'Yes, it works now',
      btnNoNeedHelp: 'No, I still need help',
      btnDontUnderstand: "I don't understand",
      btnContactIt: 'Contact IT Support',
      btnStartWork: 'Start Working on Request',
      btnMarkSolved: 'Mark Problem Solved (Ask User to Confirm)',
      btnSendToCto: 'Send to CTO for Review',
      btnCtoResolve: 'Approve & Mark Problem Solved',

      // Equipment
      equipHeadingEmp: 'My Equipment',
      equipSubEmp: 'View office equipment assigned to you, confirm newly received items, or request changes.',
      equipHeadingIt: 'Equipment Management',
      equipSubIt: 'Track assigned office equipment, handovers, returns, and maintenance.',
      reqNewEquipBtn: 'Request New Equipment',
      returnEquipBtn: 'Return Equipment',
      reportDamagedBtn: 'Report Damaged Equipment',
      confirmReceivedBtn: 'Confirm Equipment Received',
      confirmedBadge: 'Confirmed in Your Care',
      pendingConfirmBadge: 'Please Confirm Receipt',
      availableBadge: 'Available in IT Stock',
      assignedStatus: 'Assigned to You',

      // Help & Solutions (KB)
      kbHeading: 'Help and Solutions',
      kbSub: 'Simple step-by-step guides for common office IT tasks.',
      kbSearchLabel: 'Search help guides',
      kbSearchPlaceholder: 'Type a topic such as Wi-Fi, Outlook, password, or equipment…',
      kbEmpty: 'No help guides matched your search. You can still click "Get IT Help" to ask us directly.',

      // Notifications
      notifHeading: 'Notifications',
      notifSub: 'Clear updates about your support requests and equipment.',
      notifRefresh: 'Check for New Updates',
      notifEmpty: 'You have no notifications right now. Updates about your requests will show up here.',
      markReadBtn: 'Mark as Read',
      readBadge: 'Read',
      newBadge: 'Update',

      // Approvals, Reports & CTO
      approvalsHeading: 'Requests Waiting for Approval',
      approvalsSub: 'Review sensitive account, email, or equipment actions before they are carried out.',
      approvalReasonLabel: 'Reason for your decision (required)',
      approvalReasonPlaceholder: 'Briefly explain why you are approving or declining this request…',
      slaHeading: 'Support Time Targets & Operational Reports',
      slaReviewBtn: 'Check Delayed Requests',
      ctoHeading: 'CTO Review — Critical & Escalated Problems',
      ctoSub: 'High-impact office problems and requests sent to the CTO for executive review.',
      auditHeading: 'Activity History & System Status',
      auditSub: ' Authorized log of support actions and service connections.',

      // Profile
      profileHeading: 'My Profile & Support Options',
      profileSub: 'Your office details, language preference, and ways to reach IT Support.',
      profileName: 'Full Name',
      profileEmail: 'Email Address',
      profileRole: 'Role',
      profileDivision: 'Office Division',
      profileLangPref: 'Preferred Language',
      profileNeedDirectHelp: 'Need direct help from a person?',
      profileDirectHelpDesc: 'Click "Get IT Help" at any time. If automated steps do not solve your issue, click "No, I still need help" on any request and an IT Support specialist will take over.',
    },

    bn: {
      navGroup_more: 'আরও',
      navGroup_support: 'সাপোর্ট টুলস',
      navGroup_devices: 'ডিভাইস ও অনুমোদন',
      navGroup_reports: 'প্রশাসন ও প্রতিবেদন',
      navUpdates: 'আপডেট',
      healthChecking: 'সাপোর্ট সংযোগ পরীক্ষা করা হচ্ছে…',
      tryConnectionAgain: 'আবার চেষ্টা করুন',
      homeWelcome: 'হ্যালো! কীভাবে সাহায্য করতে পারি?',
      homeWelcomeHint: 'কী হচ্ছে নিজের ভাষায় বলুন, অথবা নিচে একটি বিষয় বেছে নিন।',
      homePrivacy: 'পাসওয়ার্ড বা একবার ব্যবহার করার কোড লিখবেন না।',
      compactChecking: 'AIIT যাচাই করছে',
      compactWithIt: 'আইটি সাপোর্টের কাছে',
      compactInProgress: 'আইটি কাজ করছে',
      homeOneActive: '{count}টি সক্রিয় অনুরোধ',
      homeActive: '{count}টি সক্রিয় অনুরোধ',
      homeReady: '{count}টি আপনার যাচাইয়ের জন্য প্রস্তুত',
      homeAllClear: 'সব ঠিক আছে। আপনার কোনো খোলা অনুরোধ নেই।',
      homeTopic_wifi: 'ওয়াই-ফাই ও ইন্টারনেট',
      homePrompt_wifi: 'আমার ওয়াই-ফাই বা ইন্টারনেট কাজ করছে না।',
      homeTopic_email: 'ইমেইল ও Outlook',
      homePrompt_email: 'ইমেইল বা Outlook ব্যবহার করতে সমস্যা হচ্ছে।',
      homeTopic_computer: 'কম্পিউটার ধীর বা জায়গা নেই',
      homePrompt_computer: 'আমার কম্পিউটার ধীর বা স্টোরেজ ভরে যাচ্ছে।',
      homeTopic_printer: 'প্রিন্টার',
      homePrompt_printer: 'আমার প্রিন্টার কাজ করছে না।',
      homeTopic_password: 'সাইন ইন করতে পারছি না',
      homePrompt_password: 'আমি আমার অফিস অ্যাকাউন্টে সাইন ইন করতে পারছি না।',
      homeTopic_equipment: 'অফিসের সরঞ্জাম',
      appTitle: 'AIIT — অফিস আইটি সহায়তা ও সেবা',
      appSubtitle: 'যেকোনো আইটি সমস্যায় সহজ ও দ্রুত সমাধান।',
      skipToMain: 'মূল অংশে যান',
      langLabel: 'ভাষা',
      signOut: 'সাইন আউট',
      signingInCheck: 'সাইন-ইন ব্যবস্থা যাচাই করা হচ্ছে…',
      signInHeading: 'আইটি সহায়তা পেতে সাইন ইন করুন',
      signInSub: 'সমস্যা জানাতে, অনুরোধের অগ্রগতি দেখতে বা সরঞ্জাম চাইতে আপনার অফিস অ্যাকাউন্ট ব্যবহার করুন।',
      devIdentityLabel: 'পরীক্ষামূলক অ্যাকাউন্ট (টেস্ট মোড)',
      emailLabel: 'অফিস ইমেইল ঠিকানা',
      enterpriseSignIn: 'অফিস অ্যাকাউন্ট দিয়ে সাইন ইন করুন ↗',
      devSignIn: 'সাইন ইন করুন (টেস্ট মোড) ↗',
      enterpriseNoticeReady: 'অফিস সাইন-ইন চালু আছে। আপনার অফিস ইমেইল ও পাসওয়ার্ড দিয়ে প্রবেশ করুন।',
      devNoticeReady: 'টেস্ট মোড চালু আছে। তালিকা থেকে একটি অ্যাকাউন্ট বেছে নিন বা ইমেইল লিখুন।',
      signInUnavailable: 'এই মুহূর্তে সাইন-ইন সাময়িকভাবে বন্ধ আছে। কিছুক্ষণ পর আবার চেষ্টা করুন।',
      safeSupportBanner: 'অফিস আইটি সহায়তা সহকারী — সহজ ধাপে সমাধান, এবং প্রয়োজনে আমাদের আইটি সাপোর্ট টিম সবসময় প্রস্তুত।',
      syntheticBanner: 'SYNTHETIC ENVIRONMENT — FICTIONAL DATA (পরীক্ষামূলক অফিস পরিবেশ)',
      healthReady: 'সংযোগ আছে',
      healthDegraded: 'সাপোর্ট আংশিক সচল',
      healthDown: 'সংযোগে সমস্যা হচ্ছে — আবার চেষ্টা করুন',
      retryHealth: 'পুনরায় যাচাই করুন',
      quickGetHelp: 'আইটি সহায়তা নিন',

      navSectionTitle: 'মেনু',
      navHome: 'হোম',
      navGetHelp: 'আইটি সহায়তা নিন',
      navMyRequests: 'আমার অনুরোধসমূহ',
      navSupportRequests: 'সাপোর্ট অনুরোধসমূহ',
      navAllRequests: 'সব সাপোর্ট অনুরোধ',
      navMyEquipment: 'আমার সরঞ্জাম',
      navEquipmentMgmt: 'সরঞ্জাম ব্যবস্থাপনা',
      navCustomerEquipment: 'বরাদ্দকৃত সরঞ্জাম',
      navHelpSolutions: 'সহায়তা ও সমাধান',
      navNotifications: 'বিজ্ঞপ্তি',
      navAskAiit: 'AIIT-কে বলুন',
      navCommonServices: 'সাধারণ সেবাসমূহ',
      navApprovals: 'অনুমোদনের অপেক্ষায়',
      navTerminal: 'টার্মিনাল ও অটোমেশন (Terminal & Automation)',
      navReports: 'প্রতিবেদন ও সময় লক্ষ্যমাত্রা',
      navCtoReview: 'সিটিও পর্যালোচনা ও জরুরি সমস্যা',
      navActivityHistory: 'কার্যক্রম ইতিহাস ও সিস্টেম অবস্থা',
      navProfile: 'আমার প্রোফাইল',

      role_EMPLOYEE: 'কর্মী',
      role_CUSTOMER: 'গ্রাহক',
      role_IT_ADMIN: 'আইটি সাপোর্ট বিশেষজ্ঞ',
      role_CTO: 'প্রধান প্রযুক্তি কর্মকর্তা (CTO)',
      role_SYSTEM_SERVICE: 'স্বয়ংক্রিয় সেবা',

      empGreeting: 'আজ আমরা কীভাবে আপনাকে সাহায্য করতে পারি?',
      empSub: 'আপনার আইটি সমস্যার কথা সহজ ভাষায় লিখুন। আমরা সমাধানে সাহায্য করব।',
      custGreeting: 'আজ আমরা কীভাবে আপনাকে সাহায্য করতে পারি?',
      custSub: 'কী কাজ করছে না আমাদের জানান। আমাদের সাপোর্ট টিম দ্রুত সাহায্য করবে।',
      itGreeting: 'সাপোর্ট সারসংক্ষেপ',
      itSub: 'কার সাহায্য আগে প্রয়োজন দেখুন, AIIT কী পরীক্ষা করেছে জানুন এবং অনুরোধ সমাধান করুন।',
      ctoGreeting: 'নির্বাহী সাপোর্ট সারসংক্ষেপ',
      ctoSub: 'জরুরি অফিস সমস্যা, বিলম্বিত অনুরোধ, অনুমোদন এবং বিভাগের কার্যকারিতা পর্যবেক্ষণ করুন।',

      quickBoxTitle: 'আপনার সমস্যাটি নিজের ভাষায় লিখুন',
      quickBoxHint: 'উদাহরণ: "আমার ওয়াই-ফাই বারবার বন্ধ হয়ে যাচ্ছে", "প্রিন্টার কাজ করছে না", অথবা "আমার একটি ল্যাপটপ চার্জার দরকার"। কখনো পাসওয়ার্ড লিখবেন না।',
      quickBoxPlaceholder: 'কী কাজ করছে না, আমাকে বলুন…',
      quickBoxBtn: 'অনুরোধটি দেখে নিন',
      shortcutsTitle: 'অথবা নিচের সাধারণ সমস্যা থেকে বেছে নিন',
      needAttentionTitle: 'আপনার মতামত প্রয়োজন',
      needAttentionEmpty: 'এই মুহূর্তে আপনার নিশ্চিতকরণের জন্য কিছু অপেক্ষমাণ নেই।',
      inProgressTitle: 'বর্তমানে কাজ চলছে',
      inProgressEmpty: 'এই মুহূর্তে আপনার কোনো চলমান অনুরোধ নেই।',
      recentlySolvedTitle: 'সম্প্রতি সমাধান হয়েছে',
      recentlySolvedEmpty: 'সমাধান হওয়া অনুরোধগুলো এখানে দেখা যাবে।',
      myEquipmentSummaryTitle: 'আমার কাছে থাকা অফিস সরঞ্জাম',
      myEquipmentSummaryEmpty: 'আপনার নামে বর্তমানে কোনো অফিস সরঞ্জাম তালিকাভুক্ত নেই।',
      viewAllRequests: 'সব অনুরোধ দেখুন',
      viewMyEquipment: 'আমার সরঞ্জাম দেখুন',

      sc_internet: 'ইন্টারনেট সমস্যা',
      sc_internet_desc: 'ওয়েবসাইট খুলছে না বা ইন্টারনেট ধীরগতির',
      sc_wifi: 'ওয়াই-ফাই সমস্যা',
      sc_wifi_desc: 'অফিস ওয়াই-ফাইতে সংযুক্ত হওয়া যাচ্ছে না',
      sc_email: 'ইমেইল সমস্যা',
      sc_email_desc: 'আউটলুকে মেইল আসছে না বা যাচ্ছে না',
      sc_computer: 'কম্পিউটার সমস্যা',
      sc_computer_desc: 'ল্যাপটপ বা ডেস্কটপ হ্যাং করছে বা কাজ করছে না',
      sc_printer: 'প্রিন্টার সমস্যা',
      sc_printer_desc: 'প্রিন্ট হচ্ছে না বা কিউ আটকে আছে',
      sc_password: 'পাসওয়ার্ড ও অ্যাকাউন্ট',
      sc_password_desc: 'অ্যাকাউন্ট লক হয়েছে বা অ্যাক্সেস প্রয়োজন',
      sc_software: 'সফটওয়্যার সমস্যা',
      sc_software_desc: 'কোনো অফিস অ্যাপ কাজ করছে না বা সেটআপ দরকার',
      sc_req_equip: 'নতুন সরঞ্জাম চান',
      sc_req_equip_desc: 'ল্যাপটপ, মনিটর বা অন্যান্য সরঞ্জামের অনুরোধ',
      sc_ret_equip: 'সরঞ্জাম ফেরত দিন',
      sc_ret_equip_desc: 'অব্যবহৃত বা পরিবর্তিত সরঞ্জাম জমা দিন',
      sc_other: 'অন্যান্য সমস্যা',
      sc_other_desc: 'অন্য যেকোনো আইটি সাহায্যের জন্য জানান',

      createHeading: 'আইটি সহায়তা নিন',
      createSub: 'নিচে কয়েকটি সহজ তথ্য দিন। তাৎক্ষণিক সমাধান থাকলে AIIT সাথে সাথে জানাবে, নতুবা আইটি সাপোর্ট টিমের কাছে পাঠাবে।',
      catLabel: 'আপনার কোন ধরনের সহায়তা প্রয়োজন?',
      titleLabel: 'সমস্যার সংক্ষিপ্ত বিবরণ',
      titlePlaceholder: 'উদাহরণ: ৩য় তলায় অফিস ওয়াই-ফাই সংযুক্ত হচ্ছে না',
      urgencyLabel: 'এটি আপনার কাজে কতটা প্রভাব ফেলছে?',
      urg_LOW: 'কম জরুরি — সাধারণ প্রশ্ন বা ছোট সমস্যা, আমি কাজ চালিয়ে যেতে পারছি',
      urg_MEDIUM: 'স্বাভাবিক — আমার একটি কাজ ঠিকমতো হচ্ছে না',
      urg_HIGH: 'জরুরি — আমি কাজ করতে পারছি না বা কয়েকজন আটকে আছেন',
      urg_CRITICAL: 'অত্যন্ত জরুরি — পুরো বিভাগ বা অফিসের কাজ বন্ধ হয়ে গেছে',
      descLabel: 'বিস্তারিত বলুন কী হয়েছে',
      descHint: 'আপনি কী করছিলেন এবং স্ক্রিনে কোনো বার্তা দেখলে তা লিখুন। নিরাপত্তার জন্য কখনো পাসওয়ার্ড বা ওটিপি লিখবেন না।',
      descPlaceholder: 'সহজ ভাষায় আপনার সমস্যাটি লিখুন…',
      submitBtn: 'অনুরোধ পাঠান ও সহায়তা নিন',
      submittingBtn: 'আপনার অনুরোধ পাঠানো হচ্ছে…',

      sev_LOW: 'কম জরুরি',
      sev_MEDIUM: 'স্বাভাবিক',
      sev_HIGH: 'জরুরি',
      sev_CRITICAL: 'অত্যন্ত জরুরি (অফিসব্যাপী)',

      requestsListHeadingEmp: 'আমার সাপোর্ট অনুরোধসমূহ',
      requestsListHeadingIt: 'সাপোর্ট অনুরোধসমূহ',
      searchPlaceholderEmp: 'আপনার অনুরোধ খুঁজুন…',
      searchPlaceholderIt: 'অনুরোধ নম্বর, নাম বা সমস্যা দিয়ে খুঁজুন…',
      allStatuses: 'সব অবস্থা',
      allPriorities: 'সব জরুরি মাত্রা',
      assignedToMe: 'আমার দায়িত্বপ্রাপ্ত',
      filterRefresh: 'তালিকা হালনাগাদ করুন',
      selectRequestPrompt: 'বাম পাশের তালিকা থেকে একটি অনুরোধ বেছে নিন—অগ্রগতি, সমাধানের ধাপ এবং বার্তাসমূহ এখানে দেখা যাবে।',
      noRequestsMatch: 'এই ফিল্টারে কোনো সাপোর্ট অনুরোধ পাওয়া যায়নি।',
      requestNumberLabel: 'অনুরোধ নম্বর',
      whoNeedsHelp: 'যার সহায়তা প্রয়োজন',
      problemTypeLabel: 'সমস্যার ধরন',
      urgencyHeader: 'জরুরি মাত্রা',
      waitingTimeLabel: 'অপেক্ষার সময়',
      handledByLabel: 'দায়িত্বে আছেন',
      whatHappening: 'এখন কী হচ্ছে',
      whoResponsible: 'কে দেখছেন',
      yourActionNeeded: 'আপনার করণীয়',
      whatNext: 'এরপর কী হবে',
      aiHelpTitle: 'প্রস্তাবিত সমাধানের ধাপসমূহ',
      aiTriedTitle: 'AIIT যা পরীক্ষা করেছে',
      itNextStepTitle: 'আইটি সাপোর্টের পরবর্তী করণীয়',
      approvalNeededBadge: 'অনুমোদন প্রয়োজন',
      noApprovalNeededBadge: 'অনুমোদন নিষ্প্রয়োজন',
      techDetailsToggle: 'প্রযুক্তিগত ও ডায়াগনস্টিক বিবরণ (IT / CTO)',
      historyHeading: 'অগ্রগতির সময়রেখা',
      conversationHeading: 'বার্তা ও আপডেট',
      addMessageLabel: 'বার্তা বা আপডেট পাঠান',
      addMessagePlaceholder: 'আপনার উত্তর লিখুন বা প্রশ্ন করুন…',
      sendMessageBtn: 'বার্তা পাঠান',
      attachmentsHeading: 'সংযুক্ত ফাইল ও স্ক্রিনশট',
      uploadAttachmentBtn: 'ফাইল যুক্ত করুন',
      noAttachments: 'এখনও কোনো ফাইল যুক্ত করা হয়নি।',

      btnYesSolved: 'হ্যাঁ, সমস্যার সমাধান হয়েছে',
      btnNoNeedHelp: 'না, আমার আরও সাহায্য দরকার',
      btnDontUnderstand: 'আমি বুঝতে পারছি না',
      btnContactIt: 'আইটি সাপোর্টে যোগাযোগ করুন',
      btnStartWork: 'কাজ শুরু করুন',
      btnMarkSolved: 'সমাধান সম্পন্ন (ব্যবহারকারীর নিশ্চিতকরণ চান)',
      btnSendToCto: 'সিটিওর পর্যালোচনায় পাঠান',
      btnCtoResolve: 'অনুমোদন ও সমাধান সম্পন্ন করুন',

      equipHeadingEmp: 'আমার সরঞ্জাম',
      equipSubEmp: 'আপনার নামে বরাদ্দকৃত অফিস সরঞ্জাম দেখুন, নতুন সরঞ্জাম প্রাপ্তি নিশ্চিত করুন বা পরিবর্তনের অনুরোধ করুন।',
      equipHeadingIt: 'সরঞ্জাম ব্যবস্থাপনা',
      equipSubIt: 'অফিস সরঞ্জাম বরাদ্দ, হস্তান্তর, ফেরত এবং রক্ষণাবেক্ষণ পরিচালনা করুন।',
      reqNewEquipBtn: 'নতুন সরঞ্জাম চান',
      returnEquipBtn: 'সরঞ্জাম ফেরত দিন',
      reportDamagedBtn: 'ত্রুটিপূর্ণ সরঞ্জাম জানান',
      confirmReceivedBtn: 'সরঞ্জাম বুঝে পেয়েছি নিশ্চিত করুন',
      confirmedBadge: 'প্রাপ্তি নিশ্চিতকৃত',
      pendingConfirmBadge: 'প্রাপ্তি নিশ্চিত করুন',
      availableBadge: 'স্টকে উপলব্ধ',
      assignedStatus: 'আপনার নামে বরাদ্দ',

      kbHeading: 'সহায়তা ও সমাধান',
      kbSub: 'অফিসের সাধারণ আইটি কাজের সহজ নির্দেশিকা।',
      kbSearchLabel: 'নির্দেশিকা খুঁজুন',
      kbSearchPlaceholder: 'যেমন: ওয়াই-ফাই, আউটলুক, পাসওয়ার্ড বা সরঞ্জাম লিখুন…',
      kbEmpty: 'আপনার খোঁজার সাথে মেলে এমন কোনো নির্দেশিকা পাওয়া যায়নি। সরাসরি সাহায্য পেতে "আইটি সহায়তা নিন" বোতামে ক্লিক করুন।',

      notifHeading: 'বিজ্ঞপ্তি',
      notifSub: 'আপনার সাপোর্ট অনুরোধ ও সরঞ্জাম সংক্রান্ত সব আপডেট।',
      notifRefresh: 'নতুন আপডেট দেখুন',
      notifEmpty: 'এই মুহূর্তে কোনো নতুন বিজ্ঞপ্তি নেই।',
      markReadBtn: 'পঠিত হিসেবে চিহ্নিত করুন',
      readBadge: 'পঠিত',
      newBadge: 'নতুন আপডেট',

      approvalsHeading: 'অনুমোদনের অপেক্ষায় থাকা অনুরোধ',
      approvalsSub: 'অ্যাকাউন্ট, ইমেইল বা সরঞ্জাম সংক্রান্ত সংবেদনশীল কাজ সম্পাদনের আগে যাচাই ও অনুমোদন করুন।',
      approvalReasonLabel: 'সিদ্ধান্তের কারণ (আবশ্যক)',
      approvalReasonPlaceholder: 'কেন অনুমোদন বা প্রত্যাখ্যান করছেন তা সংক্ষেপে লিখুন…',
      slaHeading: 'সাপোর্ট সময় লক্ষ্যমাত্রা ও প্রতিবেদন',
      slaReviewBtn: 'বিলম্বিত অনুরোধ যাচাই করুন',
      ctoHeading: 'সিটিও পর্যালোচনা — জরুরি ও উচ্চ-পর্যায়ের সমস্যা',
      ctoSub: 'অফিসের গুরুত্বপূর্ণ সমস্যা এবং সিটিওর সিদ্ধান্তের জন্য পাঠানো অনুরোধসমূহ।',
      auditHeading: 'কার্যক্রম ইতিহাস ও সিস্টেম অবস্থা',
      auditSub: 'সাপোর্ট কার্যক্রম এবং সেবা সংযোগের অনুমোদিত রেকর্ড।',

      profileHeading: 'আমার প্রোফাইল ও সহায়তা তথ্য',
      profileSub: 'আপনার অফিস পরিচয়, পছন্দের ভাষা এবং আইটি সাপোর্টে যোগাযোগের উপায়।',
      profileName: 'পূর্ণ নাম',
      profileEmail: 'ইমেইল ঠিকানা',
      profileRole: 'ভূমিকা',
      profileDivision: 'অফিস বিভাগ',
      profileLangPref: 'পছন্দের ভাষা',
      profileNeedDirectHelp: 'সরাসরি কোনো আইটি কর্মীর সাহায্য প্রয়োজন?',
      profileDirectHelpDesc: 'যেকোনো সময় "আইটি সহায়তা নিন" চাপুন। স্বয়ংক্রিয় নির্দেশনায় কাজ না হলে অনুরোধের ভেতরে "না, আমার আরও সাহায্য দরকার" বোতাম চাপলে সরাসরি আইটি সাপোর্ট বিশেষজ্ঞ দায়িত্ব নেবেন।',
    },
  };

  // Plain-language lifecycle definitions for all 12 TicketStatus values
  const STATUS_GUIDE = {
    NEW: {
      step: 1,
      icon: '●',
      badge: 'badge-status',
      en: {
        label: 'Request Received',
        happening: 'We have received your request and logged it safely.',
        who: 'AIIT Support Assistant',
        action: 'Nothing right now.',
        next: 'AIIT will check your problem in a moment.',
      },
      bn: {
        label: 'অনুরোধ গৃহীত হয়েছে',
        happening: 'আমরা আপনার অনুরোধটি পেয়েছি এবং তালিকাভুক্ত করেছি।',
        who: 'AIIT সাপোর্ট সহকারী',
        action: 'এই মুহূর্তে আপনার কিছু করতে হবে না।',
        next: 'AIIT এখন আপনার সমস্যাটি পরীক্ষা করবে।',
      },
    },
    TRIAGED: {
      step: 1,
      icon: '●',
      badge: 'badge-status',
      en: {
        label: 'Request Organized',
        happening: 'Your request has been matched to the right support area.',
        who: 'AIIT Support Assistant',
        action: 'Nothing right now.',
        next: 'AIIT will check if there is a quick fix or connect IT Support.',
      },
      bn: {
        label: 'অনুরোধ যাচাইকৃত',
        happening: 'আপনার অনুরোধটি সঠিক সহায়তা বিভাগে যুক্ত করা হয়েছে।',
        who: 'AIIT সাপোর্ট সহকারী',
        action: 'আপনার কিছু করতে হবে না।',
        next: 'AIIT সমাধান খুঁজবে অথবা আইটি সাপোর্টে পাঠাবে।',
      },
    },
    AI_HANDLING: {
      step: 2,
      icon: '◐',
      badge: 'badge-status',
      en: {
        label: 'AIIT is Checking Your Problem',
        happening: 'AIIT is checking your problem and looking up safe troubleshooting steps.',
        who: 'AIIT Support Assistant',
        action: 'Please wait a moment or click refresh to see the update.',
        next: 'You will either get simple steps to try, or IT Support will take over automatically.',
      },
      bn: {
        label: 'AIIT আপনার সমস্যা পরীক্ষা করছে',
        happening: 'AIIT আপনার সমস্যাটি যাচাই করছে এবং নিরাপদ সমাধানের ধাপ খুঁজছে।',
        who: 'AIIT সাপোর্ট সহকারী',
        action: 'অনুগ্রহ করে একটু অপেক্ষা করুন।',
        next: 'আপনাকে সহজ কিছু ধাপ দেওয়া হবে, অথবা আইটি সাপোর্ট দায়িত্ব নেবে।',
      },
    },
    AWAITING_USER: {
      step: 3,
      icon: '!',
      badge: 'badge-it',
      en: {
        label: 'Waiting for Your Response',
        happening: 'Support needs a quick piece of information from you to continue.',
        who: 'Waiting on You (with IT Support)',
        action: 'Please reply in the Messages section below.',
        next: 'As soon as you reply, IT Support will continue working on your request.',
      },
      bn: {
        label: 'আপনার উত্তরের অপেক্ষায়',
        happening: 'কাজ এগিয়ে নিতে আপনার কাছ থেকে সামান্য তথ্য প্রয়োজন।',
        who: 'আপনার উত্তরের অপেক্ষায় (আইটি সাপোর্ট)',
        action: 'নিচের বার্তা অংশে আপনার উত্তর লিখুন।',
        next: 'আপনার উত্তর পেলেই আইটি সাপোর্ট পরবর্তী পদক্ষেপ নেবে।',
      },
    },
    ASSIGNED_TO_IT: {
      step: 2,
      icon: '◐',
      badge: 'badge-it',
      en: {
        label: 'IT Support Will Help You',
        happening: 'Your request is with our human IT Support team.',
        who: 'IT Support Team',
        action: 'No action needed unless you want to add more details below.',
        next: 'An IT Support specialist will start working on your problem and send you an update.',
      },
      bn: {
        label: 'আইটি সাপোর্ট আপনাকে সাহায্য করবে',
        happening: 'আপনার অনুরোধটি আমাদের আইটি সাপোর্ট টিমের কাছে পাঠানো হয়েছে।',
        who: 'আইটি সাপোর্ট টিম',
        action: 'নতুন কিছু জানাতে না চাইলে আপনাকে কিছু করতে হবে না।',
        next: 'একজন আইটি বিশেষজ্ঞ কাজ শুরু করে আপনাকে আপডেট জানাবেন।',
      },
    },
    IN_PROGRESS: {
      step: 3,
      icon: '◐',
      badge: 'badge-it',
      en: {
        label: 'IT Support is Working on It',
        happening: 'An IT Support specialist is actively fixing your problem right now.',
        who: 'IT Support Specialist',
        action: 'No action needed unless IT asks you a question in Messages.',
        next: 'IT Support will let you know as soon as the fix is ready for you to check.',
      },
      bn: {
        label: 'আইটি সাপোর্ট এটি নিয়ে কাজ করছে',
        happening: 'একজন আইটি বিশেষজ্ঞ বর্তমানে আপনার সমস্যাটি সমাধান করছেন।',
        who: 'আইটি সাপোর্ট বিশেষজ্ঞ',
        action: 'কোনো প্রশ্ন না করা হলে আপনাকে কিছু করতে হবে না।',
        next: 'সমাধান প্রস্তুত হলেই আপনাকে নিশ্চিত করার জন্য জানানো হবে।',
      },
    },
    AWAITING_APPROVAL: {
      step: 2,
      icon: '⧗',
      badge: 'badge-it',
      en: {
        label: 'Waiting for Approval',
        happening: 'This request needs manager or IT security approval before changes can be made.',
        who: 'IT Support / Approving Manager',
        action: 'Nothing right now — we have already requested the approval.',
        next: 'Once approved, IT Support will complete your request and notify you.',
      },
      bn: {
        label: 'অনুমোদনের অপেক্ষায়',
        happening: 'নিরাপত্তার কারণে পরিবর্তনটি করার আগে অনুমোদন প্রয়োজন।',
        who: 'আইটি সাপোর্ট / অনুমোদনকারী কর্মকর্তা',
        action: 'আপনার কিছু করতে হবে না—অনুমোদনের জন্য পাঠানো হয়েছে।',
        next: 'অনুমোদন পেলেই কাজটি সম্পন্ন করে আপনাকে জানানো হবে।',
      },
    },
    ESCALATED_TO_CTO: {
      step: 3,
      icon: '▲',
      badge: 'badge-cto',
      en: {
        label: 'Sent to the CTO for Review',
        happening: 'Because this is an important or high-impact issue, senior leadership (the CTO) is reviewing it.',
        who: 'Chief Technology Officer (CTO) & Senior IT',
        action: 'No action needed from you.',
        next: 'Senior leadership and IT Support will coordinate the fix and update you.',
      },
      bn: {
        label: 'সিটিওর পর্যালোচনায় পাঠানো হয়েছে',
        happening: 'সমস্যাটি গুরুত্বপূর্ণ হওয়ায় প্রধান প্রযুক্তি কর্মকর্তা (CTO) এটি পর্যালোচনা করছেন।',
        who: 'প্রধান প্রযুক্তি কর্মকর্তা (CTO) ও সিনিয়র আইটি',
        action: 'আপনার কোনো করণীয় নেই।',
        next: 'সিনিয়র টিম সমাধান সম্পন্ন করে আপনাকে আপডেট দেবে।',
      },
    },
    RESOLVED_PENDING_CONFIRMATION: {
      step: 4,
      icon: '✓',
      badge: 'badge-resolved',
      en: {
        label: 'Ready for you to check',
        happening: 'A solution or set of steps is ready. We want to make sure everything is truly working for you.',
        who: 'Waiting for Your Confirmation',
        action: 'Please check if your problem is fixed and click "Yes, it works now" or "No, I still need help".',
        next: 'If it works, we will close the request. If not, IT Support will help you right away.',
      },
      bn: {
        label: 'এখন কাজ করছে কি না দেখুন',
        happening: 'একটি সমাধান দেওয়া হয়েছে। আপনার কাজ ঠিকমতো হচ্ছে কি না তা আমরা নিশ্চিত হতে চাই।',
        who: 'আপনার নিশ্চিতকরণের অপেক্ষায়',
        action: 'সমস্যা ঠিক হলে "হ্যাঁ, সমস্যার সমাধান হয়েছে" চাপুন, না হলে "না, আমার আরও সাহায্য দরকার" চাপুন।',
        next: 'ঠিক হয়ে গেলে অনুরোধটি সমাপ্ত হবে, আর না হলে সাথে সাথে আইটি সাপোর্ট দায়িত্ব নেবে।',
      },
    },
    CLOSED: {
      step: 4,
      icon: '✓',
      badge: 'badge-resolved',
      en: {
        label: 'Request Completed',
        happening: 'This support request has been solved and closed.',
        who: 'Completed',
        action: 'Nothing needed.',
        next: 'If the problem ever comes back, click "Get IT Help" to start a new request.',
      },
      bn: {
        label: 'অনুরোধ সম্পন্ন হয়েছে',
        happening: 'এই সমস্যার সমাধান হয়ে অনুরোধটি সমাপ্ত করা হয়েছে।',
        who: 'সম্পন্ন',
        action: 'কোনো করণীয় নেই।',
        next: 'ভবিষ্যতে আবার সমস্যা হলে "আইটি সহায়তা নিন" থেকে নতুন অনুরোধ করতে পারবেন।',
      },
    },
    REOPENED: {
      step: 2,
      icon: '↻',
      badge: 'badge-it',
      en: {
        label: 'Reopened — Sent to IT Support',
        happening: 'You let us know the problem is still happening, so we reopened your request.',
        who: 'IT Support Team',
        action: 'Feel free to add any extra details in Messages below.',
        next: 'An IT Support specialist will follow up with you directly.',
      },
      bn: {
        label: 'পুনরায় খোলা হয়েছে — আইটি সাপোর্টে পাঠানো হয়েছে',
        happening: 'সমস্যাটি থেকে যাওয়ায় আপনার অনুরোধটি পুনরায় আইটি সাপোর্টে দেওয়া হয়েছে।',
        who: 'আইটি সাপোর্ট টিম',
        action: 'চাইলে নিচে বার্তায় অতিরিক্ত তথ্য যোগ করতে পারেন।',
        next: 'একজন আইটি বিশেষজ্ঞ সরাসরি আপনার সাথে যোগাযোগ করবেন।',
      },
    },
    FAILED_RETRY: {
      step: 2,
      icon: '!',
      badge: 'badge-cto',
      en: {
        label: 'Automated Check Paused — IT Support Will Help',
        happening: 'An automated check could not finish, so IT Support is stepping in.',
        who: 'IT Support Team',
        action: 'No action needed from you.',
        next: 'IT Support will check the issue manually and update you.',
      },
      bn: {
        label: 'স্বয়ংক্রিয় পরীক্ষা থেমেছে — আইটি সাপোর্ট দেখবে',
        happening: 'স্বয়ংক্রিয় পরীক্ষা শেষ করা যায়নি, তাই আইটি সাপোর্ট দায়িত্ব নিচ্ছে।',
        who: 'আইটি সাপোর্ট টিম',
        action: 'আপনার কিছু করতে হবে না।',
        next: 'আইটি সাপোর্ট সরাসরি পরীক্ষা করে আপনাকে জানাবে।',
      },
    },
  };

  const CATEGORY_FRIENDLY = {
    'cat-internet-conn': {
      en: ['Internet, Wi-Fi & VPN', 'Trouble opening websites, weak Wi-Fi, or remote connection issues.'],
      bn: ['ইন্টারনেট, ওয়াই-ফাই ও ভিপিএন', 'ওয়েবসাইট না খোলা, ওয়াই-ফাই সংযোগ বিচ্ছিন্ন হওয়া বা ভিপিএন সমস্যা।'],
    },
    'cat-outlook-config': {
      en: ['Email & Outlook Setup', 'Problems sending or receiving email, or setting up Outlook on your device.'],
      bn: ['ইমেইল ও আউটলুক সহায়তা', 'মেইল পাঠানো বা পাওয়ায় সমস্যা, অথবা ডিভাইসে আউটলুক সেটআপ।'],
    },
    'cat-equipment-handover': {
      en: ['Request or Return Equipment', 'Ask for a laptop, monitor, charger, or return office equipment.'],
      bn: ['সরঞ্জাম গ্রহণ বা ফেরত', 'নতুন ল্যাপটপ, মনিটর, চার্জার চাওয়া বা অফিস সরঞ্জাম ফেরত দেওয়া।'],
    },
    'cat-email-provisioning': {
      en: ['New Office Email Account', 'Request a new official email address (reviewed by IT Support).'],
      bn: ['নতুন অফিস ইমেইল অ্যাকাউন্ট', 'নতুন দাফতরিক ইমেইল ঠিকানার জন্য আবেদন (আইটি অনুমোদন সাপেক্ষে)।'],
    },
    'cat-ad-account': {
      en: ['Account, Password & Folder Access', 'Help with locked accounts, passwords, or shared folder permissions.'],
      bn: ['অ্যাকাউন্ট, পাসওয়ার্ড ও ফোল্ডার অ্যাক্সেস', 'লক হওয়া অ্যাকাউন্ট, পাসওয়ার্ড বা শেয়ার্ড ফোল্ডারের অনুমতি।'],
    },
    'cat-hardware-incident': {
      en: ['Computer, Printer or Software Issue', 'Broken laptop, frozen software, full storage, or office hardware trouble.'],
      bn: ['কম্পিউটার, প্রিন্টার বা সফটওয়্যার সমস্যা', 'ল্যাপটপ ত্রুটি, অ্যাপ হ্যাং হওয়া বা অফিস যন্ত্রপাতির সমস্যা।'],
    },
    'cat-synthetic-printer-queue': {
      en: ['Office Printer Problem', 'Check why print jobs are stuck or a floor printer is unavailable.'],
      bn: ['অফিস প্রিন্টার সমস্যা', 'প্রিন্ট আটকে থাকা বা প্রিন্টার কাজ না করার সমাধান।'],
    },
    'cat-synthetic-self-unlock': {
      en: ['Unlock My Account', 'Ask IT Support to review and unlock your signed-in office account.'],
      bn: ['আমার অ্যাকাউন্ট আনলক করুন', 'লক হওয়া অফিস অ্যাকাউন্ট যাচাই ও আনলক করার অনুরোধ।'],
    },
    'cat-synthetic-mailbox': {
      en: ['Set Up My Office Mailbox', 'Request an IT-approved mailbox for your office account.'],
      bn: ['আমার অফিস মেইলবক্স চালু করুন', 'আপনার অ্যাকাউন্টের জন্য আইটি অনুমোদিত মেইলবক্সের অনুরোধ।'],
    },
  };

  const FIELD_HINTS = {
    osPlatform: {
      en: 'Choose the type of computer or phone where email is having trouble.',
      bn: 'আপনি কোন ডিভাইসে ইমেইল ব্যবহার করছেন তা বেছে নিন।',
    },
    outlookVersion: {
      en: 'Optional — leave blank if you are not sure.',
      bn: 'ঐচ্ছিক — নিশ্চিত না হলে ফাঁকা রাখুন।',
    },
    connectionType: {
      en: 'Choose how your computer connects (Wi-Fi, cable, or working from home).',
      bn: 'আপনি কীভাবে যুক্ত আছেন তা বেছে নিন (ওয়াই-ফাই, কেবল বা ভিপিএন)।',
    },
    floorLocation: {
      en: 'Tell us your floor, room, or desk so IT knows where the issue is happening.',
      bn: 'আপনার ফ্লোর, কক্ষ বা ডেস্কের অবস্থান লিখুন।',
    },
    handoverType: {
      en: 'Choose whether you need new equipment, a replacement, or want to return equipment.',
      bn: 'নতুন সরঞ্জাম চান, পরিবর্তন চান, নাকি ফেরত দিতে চান তা বেছে নিন।',
    },
    equipmentType: {
      en: 'Select the type of equipment you need help with.',
      bn: 'কোন ধরনের সরঞ্জাম প্রয়োজন তা নির্বাচন করুন।',
    },
    desiredEmailPrefix: {
      en: 'Enter the name part before the @ sign (for example: rahim.ahmed).',
      bn: '@ চিহ্নের আগের অংশটি লিখুন (যেমন: rahim.ahmed)।',
    },
    managerEmail: {
      en: "Enter your manager's work email address so IT can confirm approval.",
      bn: 'অনুমোদনের জন্য আপনার ম্যানেজারের অফিস ইমেইল লিখুন।',
    },
    targetAdGroup: {
      en: 'Write the name of the shared folder, system, or account access you need.',
      bn: 'যে ফোল্ডার, সিস্টেম বা অ্যাকাউন্টে অ্যাক্সেস প্রয়োজন তার নাম লিখুন।',
    },
    businessJustification: {
      en: 'Briefly explain how this access helps your daily work.',
      bn: 'আপনার কাজের জন্য কেন এই অ্যাক্সেস প্রয়োজন তা সংক্ষেপে লিখুন।',
    },
    impactedSystems: {
      en: 'Write which computer, printer, or program is affected (for example: My laptop).',
      bn: 'কোন কম্পিউটার, প্রিন্টার বা সফটওয়্যারে সমস্যা হচ্ছে লিখুন (যেমন: আমার ল্যাপটপ)।',
    },
    sbuWideImpact: {
      en: 'Choose Yes if many people in your office have the same problem right now.',
      bn: 'অফিসের আরও অনেকের একই সমস্যা হলে Yes (হ্যাঁ) বেছে নিন।',
    },
  };

  const EVENT_LABELS = {
    SOCC_LATENCY_ADMITTED: { en: 'AIIT is checking connection speed', bn: 'AIIT সংযোগের গতি যাচাই করছে' },
    SOCC_LATENCY_RECONCILED: { en: 'AIIT checked the repair result', bn: 'AIIT সমাধানের ফল যাচাই করেছে' },
    SOCC_DNS_ADMITTED: { en: 'AIIT is checking the internet connection', bn: 'AIIT ইন্টারনেট সংযোগ যাচাই করছে' },
    SOCC_DNS_RECONCILED: { en: 'AIIT checked the repair result', bn: 'AIIT সমাধানের ফল যাচাই করেছে' },
    TICKET_CREATED: { en: 'Support request submitted', bn: 'সাপোর্ট অনুরোধ জমা দেওয়া হয়েছে' },
    TICKET_TRIAGED: { en: 'Request matched to the right support area', bn: 'সঠিক সহায়তা বিভাগে যুক্ত করা হয়েছে' },
    AI_HANDLING_STARTED: { en: 'AIIT started checking your problem', bn: 'AIIT আপনার সমস্যা পরীক্ষা শুরু করেছে' },
    AI_PROPOSED_RESOLUTION: { en: 'AIIT suggested steps to solve the problem', bn: 'AIIT সমাধানের ধাপ প্রস্তাব করেছে' },
    ASSIGNED_TO_IT_QUEUE: { en: 'Sent to IT Support team', bn: 'আইটি সাপোর্ট টিমের কাছে পাঠানো হয়েছে' },
    TICKET_REASSIGNED: { en: 'Assigned to an IT Support specialist', bn: 'একজন আইটি বিশেষজ্ঞকে দায়িত্ব দেওয়া হয়েছে' },
    REOPENED_TICKET_ASSIGNED_TO_IT: { en: 'Reopened and sent to IT Support', bn: 'পুনরায় খুলে আইটি সাপোর্টে পাঠানো হয়েছে' },
    COMMENT_ADDED: { en: 'New message added', bn: 'নতুন বার্তা যোগ হয়েছে' },
    INTERNAL_NOTE_ADDED: { en: 'Internal IT Support note recorded', bn: 'অভ্যন্তরীণ আইটি নোট সংরক্ষিত হয়েছে' },
    TICKET_ESCALATED_TO_CTO: { en: 'Sent to the CTO for executive review', bn: 'সিটিওর পর্যালোচনায় পাঠানো হয়েছে' },
    SLA_RESOLUTION_BREACH_ESCALATION: { en: 'Support taking longer than expected — sent to CTO', bn: 'নির্ধারিত সময়ের বেশি লাগায় সিটিওর কাছে পাঠানো হয়েছে' },
    STATUS_CHANGED_TO_IN_PROGRESS: { en: 'IT Support started working on your request', bn: 'আইটি সাপোর্ট কাজ শুরু করেছে' },
    STATUS_CHANGED_TO_RESOLVED_PENDING_CONFIRMATION: { en: 'Marked as solved — waiting for your confirmation', bn: 'সমাধান প্রস্তুত — আপনার নিশ্চিতকরণের অপেক্ষায়' },
    STATUS_CHANGED_TO_CLOSED: { en: 'Confirmed solved and completed', bn: 'সমাধান নিশ্চিত ও সমাপ্ত হয়েছে' },
    STATUS_CHANGED_TO_REOPENED: { en: 'Marked as still needing help', bn: 'আরও সাহায্যের জন্য পুনরায় খোলা হয়েছে' },
  };

  function t(key) {
    return UI[currentLang]?.[key] ?? UI.en[key] ?? key;
  }

  function statusInfo(status) {
    const entry = STATUS_GUIDE[status] || {
      step: 2,
      icon: '●',
      badge: 'badge-status',
      en: {
        label: String(status || 'In Progress').replaceAll('_', ' '),
        happening: 'Your request is being processed.',
        who: 'IT Support',
        action: 'No action needed right now.',
        next: 'We will update you when the next step is ready.',
      },
      bn: {
        label: 'প্রক্রিয়াধীন',
        happening: 'আপনার অনুরোধটি প্রক্রিয়াধীন আছে।',
        who: 'আইটি সাপোর্ট',
        action: 'এই মুহূর্তে কিছু করতে হবে না।',
        next: 'পরবর্তী আপডেট পাওয়া মাত্র জানানো হবে।',
      },
    };
    const localized = entry[currentLang] || entry.en;
    return { step: entry.step, icon: entry.icon, badge: entry.badge, ...localized };
  }

  function categoryInfo(cat) {
    const mapped = CATEGORY_FRIENDLY[cat?.id];
    if (mapped) {
      const [name, desc] = mapped[currentLang] || mapped.en;
      return { name, description: desc };
    }
    return {
      name: cat?.name || 'IT Support',
      description: cat?.description || t('createSub'),
    };
  }

  function fieldHint(fieldKey) {
    const entry = FIELD_HINTS[fieldKey];
    if (!entry) return '';
    return entry[currentLang] || entry.en || '';
  }

  function eventLabel(eventType) {
    const lifecycle = {
      SOCC_LIFECYCLE_REQUESTED:['Account support requested','অ্যাকাউন্ট সহায়তার অনুরোধ করা হয়েছে'],
      SOCC_LIFECYCLE_APPROVED:['IT approved the account change','আইটি অ্যাকাউন্ট পরিবর্তন অনুমোদন করেছে'],
      SOCC_LIFECYCLE_FINISHED:['IT checked the account result','আইটি অ্যাকাউন্টের ফল যাচাই করেছে'],
    }[eventType];
    if (lifecycle) return lifecycle[currentLang==='bn'?1:0];
    const entry = EVENT_LABELS[eventType];
    if (entry) return entry[currentLang] || entry.en;
    if (/^SOCC_LIVE_[A-Z]+_ADMITTED$/.test(eventType)) {
      return currentLang === 'bn' ? 'AIIT সংযোগ পরীক্ষা করছে' : 'AIIT started checking the connection';
    }
    if (/^SOCC_LIVE_[A-Z]+_RECONCILED$/.test(eventType)) {
      return currentLang === 'bn' ? 'AIIT সংযোগ পরীক্ষার ফল নথিভুক্ত করেছে' : 'AIIT recorded the connection check';
    }
    return String(eventType || '').replaceAll('_', ' ');
  }

  // Exact reasons the API gives. They come first, so a refused origin or an expired session never reads as a missing permission.
  const ERROR_CODES = {
    ORIGIN_DENIED: ['This page was opened from an address AIIT does not accept, so the request was blocked. Open AIIT from its usual address and try again. If it keeps happening, tell IT Support.',
      'এই পাতাটি এমন ঠিকানা থেকে খোলা হয়েছে যা AIIT গ্রহণ করে না, তাই অনুরোধটি আটকানো হয়েছে। AIIT-এর নিয়মিত ঠিকানা থেকে খুলে আবার চেষ্টা করুন। সমস্যা থাকলে আইটি সাপোর্টকে জানান।'],
    CSRF_DENIED: ['This page is out of date, so the request was blocked for your security. Reload the page and try again.',
      'পাতাটি পুরোনো হয়ে গেছে, তাই নিরাপত্তার জন্য অনুরোধটি আটকানো হয়েছে। পাতাটি রিলোড করে আবার চেষ্টা করুন।'],
    DEVICE_PENDING_APPROVAL: ['This computer is still waiting for IT approval. Until then you can use Ask AIIT, see this computer and open help requests.',
      'এই কম্পিউটারটি এখনও আইটির অনুমোদনের অপেক্ষায় আছে। ততক্ষণ Ask AIIT ব্যবহার করতে, এই কম্পিউটার দেখতে ও সাহায্যের অনুরোধ খুলতে পারবেন।'],
    API_BUSY: ['AIIT is handling many requests right now. Please wait a few seconds and try again.',
      'AIIT এখন অনেক অনুরোধ সামলাচ্ছে। কয়েক সেকেন্ড অপেক্ষা করে আবার চেষ্টা করুন।'],
    OFFLINE: ['Your computer is offline. Check your Wi-Fi or network cable, then try again.',
      'আপনার কম্পিউটার অফলাইনে আছে। Wi-Fi বা নেটওয়ার্ক কেবল দেখে আবার চেষ্টা করুন।'],
  };
  const SIGNED_OUT_CODES = ['SESSION_EXPIRED', 'UNAUTHORIZED'];

  function friendlyError(rawMessage, statusCode, code) {
    const msg = String(rawMessage || '').trim();
    const exact = Object.hasOwn(ERROR_CODES, String(code)) ? ERROR_CODES[code] : null;
    if (exact) return exact[currentLang === 'bn' ? 1 : 0];
    if (SIGNED_OUT_CODES.includes(code)) statusCode = 401;
    if (code === 'RATE_LIMIT_EXCEEDED') statusCode = 429;
    if (/Session expired or invalid/i.test(msg) || statusCode === 401) {
      return currentLang === 'bn'
        ? 'নিরাপত্তার স্বার্থে আপনাকে সাইন আউট করা হয়েছে (Session expired or invalid)। অনুগ্রহ করে আবার সাইন ইন করুন।'
        : 'For your security, you have been signed out (Session expired or invalid). Please sign in again.';
    }
    if (/Your session is still active/i.test(msg)) {
      return currentLang === 'bn'
        ? 'এই মুহূর্তে সাইন আউট সম্পন্ন করা যায়নি। আপনার সেশন এখনও চালু আছে (Your session is still active)—অনুগ্রহ করে আবার চেষ্টা করুন।'
        : 'We could not sign you out right now. Your session is still active — please try signing out again.';
    }
    if (/Ticket changed/i.test(msg)) {
      return currentLang === 'bn'
        ? 'ইতিমধ্যে অনুরোধটি আপডেট হয়েছে (Ticket changed)। নতুন তথ্য দেখে আবার চেষ্টা করুন।'
        : 'This request was just updated by someone else (Ticket changed). We refreshed the latest details — please review and try again.';
    }
    if (/Request timed out/i.test(msg)) {
      return currentLang === 'bn'
        ? 'সার্ভার থেকে সাড়া পেতে স্বাভাবিকের চেয়ে বেশি সময় লাগছে। কিছুক্ষণ অপেক্ষা করে আবার চেষ্টা করুন, অথবা আইটি সাপোর্টে জানান।'
        : 'The support service took too long to respond. Please wait a moment and try again.';
    }
    if (/API unavailable|BAD_GATEWAY|Backend API is unavailable/i.test(msg) || statusCode === 502) {
      return currentLang === 'bn'
        ? 'সাপোর্ট সার্ভারের সাথে এই মুহূর্তে সংযোগ করা যাচ্ছে না। কিছুক্ষণ পর "আবার চেষ্টা করুন" চাপুন।'
        : 'Support is temporarily unreachable right now. Please wait a few seconds and try again.';
    }
    if (statusCode === 403 || /not authorized|FORBIDDEN|do not have permission/i.test(msg)) {
      return currentLang === 'bn'
        ? 'এই তথ্য দেখার বা পরিবর্তন করার অনুমতি আপনার অ্যাকাউন্টে নেই। সাহায্যের জন্য আইটি সাপোর্টে যোগাযোগ করুন।'
        : "You don't have permission to perform that action. If you need access, please submit a request to IT Support.";
    }
    if (statusCode === 429 || /Too many requests|rate limit/i.test(msg)) {
      return currentLang === 'bn'
        ? 'খুব অল্প সময়ে অনেকগুলো অনুরোধ পাঠানো হয়েছে। অনুগ্রহ করে কয়েক সেকেন্ড অপেক্ষা করে আবার চেষ্টা করুন।'
        : 'A lot of requests were sent at once. Please wait a few seconds and try again.';
    }
    if (statusCode === 503 || /UNAVAILABLE/i.test(msg)) {
      return currentLang === 'bn'
        ? `সেবাটি সাময়িকভাবে ব্যস্ত আছে (${msg})। কিছুক্ষণ পর আবার চেষ্টা করুন অথবা আইটি সাপোর্টে পাঠান।`
        : `${msg ? msg + ' — ' : ''}This service is temporarily unavailable. Please try again shortly, or send your request to IT Support.`;
    }
    if (/between 5 and 200|at least 5/i.test(msg)) {
      return currentLang === 'bn'
        ? 'অনুগ্রহ করে সমস্যার একটি সংক্ষিপ্ত শিরোনাম লিখুন (কমপক্ষে ৫ অক্ষর)।'
        : 'Please write a short summary of at least 5 characters so we know what the problem is.';
    }
    if (/between 10 and 5000|at least 10/i.test(msg)) {
      return currentLang === 'bn'
        ? 'অনুগ্রহ করে সমস্যাটি সম্পর্কে আরেকটু বিস্তারিত লিখুন (কমপক্ষে ১০ অক্ষর)।'
        : 'Please describe your problem in a bit more detail (at least 10 characters) before continuing.';
    }
    return msg || (currentLang === 'bn' ? 'কিছু একটা সমস্যা হয়েছে। অনুগ্রহ করে আবার চেষ্টা করুন।' : 'Something went wrong. Please try again or contact IT Support.');
  }

  function inferShortcutPreset(shortcutKey, categories) {
    const has = id => categories.some(c => c.id === id);
    const presets = {
      internet: {
        categoryId: 'cat-internet-conn',
        titleEn: 'Internet is not working on my computer',
        titleBn: 'আমার কম্পিউটারে ইন্টারনেট কাজ করছে না',
        fields: {},
      },
      wifi: {
        categoryId: 'cat-internet-conn',
        titleEn: 'Cannot connect to office Wi-Fi',
        titleBn: 'অফিস ওয়াই-ফাইতে সংযুক্ত হতে পারছি না',
        fields: { connectionType: 'Corporate Wi-Fi' },
      },
      email: {
        categoryId: 'cat-outlook-config',
        titleEn: 'Outlook email is not sending or receiving',
        titleBn: 'আউটলুক ইমেইল কাজ করছে না',
        fields: {},
      },
      computer: {
        categoryId: 'cat-hardware-incident',
        titleEn: 'My office computer is having a problem',
        titleBn: 'আমার অফিস কম্পিউটারে সমস্যা হচ্ছে',
        fields: { impactedSystems: 'My office computer', sbuWideImpact: 'false' },
      },
      printer: {
        categoryId: has('cat-synthetic-printer-queue') ? 'cat-synthetic-printer-queue' : 'cat-hardware-incident',
        titleEn: 'Office printer is not printing',
        titleBn: 'অফিস প্রিন্টারে প্রিন্ট হচ্ছে না',
        fields: has('cat-synthetic-printer-queue') ? {} : { impactedSystems: 'Office floor printer', sbuWideImpact: 'false' },
      },
      password: {
        categoryId: has('cat-synthetic-self-unlock') ? 'cat-synthetic-self-unlock' : 'cat-ad-account',
        titleEn: 'Need help signing in / unlocking my account',
        titleBn: 'অ্যাকাউন্ট আনলক বা পাসওয়ার্ড সহায়তা প্রয়োজন',
        fields: has('cat-synthetic-self-unlock')
          ? {}
          : { targetAdGroup: 'My office sign-in account', businessJustification: 'Need account access to continue my daily work' },
      },
      software: {
        categoryId: 'cat-hardware-incident',
        titleEn: 'An office software application is not working',
        titleBn: 'অফিসের একটি সফটওয়্যার কাজ করছে না',
        fields: { impactedSystems: 'Office desktop application', sbuWideImpact: 'false' },
      },
      'request-equipment': {
        categoryId: 'cat-equipment-handover',
        titleEn: 'Request office equipment',
        titleBn: 'নতুন অফিস সরঞ্জামের অনুরোধ',
        fields: { handoverType: 'New Handover' },
      },
      'return-equipment': {
        categoryId: 'cat-equipment-handover',
        titleEn: 'Return office equipment',
        titleBn: 'অফিস সরঞ্জাম ফেরত দেওয়ার অনুরোধ',
        fields: { handoverType: 'Equipment Return / Takeover' },
      },
      other: {
        categoryId: 'cat-internet-conn',
        titleEn: '',
        titleBn: '',
        fields: {},
      },
    };
    const chosen = presets[shortcutKey] || presets.other;
    const title = currentLang === 'bn' ? chosen.titleBn : chosen.titleEn;
    return { categoryId: chosen.categoryId, title, fields: chosen.fields };
  }

  function inferCategoryFromFreeText(text, categories) {
    const s = String(text || '').toLowerCase();
    const has = id => categories.some(c => c.id === id);
    if (has('cat-socc-lifecycle') && /forgot.*password|password.*expired|পাসওয়ার্ড.*ভুলে/.test(s)) {
      return {categoryId:'cat-socc-lifecycle',title:s.slice(0,80),fields:{lifecycleAction:'password-reset'}};
    }
    const officeReview = [
      ['cat-socc-security-report', /phish|suspicious (email|message)|unrecognized sign.in|unauthorized access|possible malware|stolen (laptop|device)|credential disclosure/],
      ['cat-socc-windows-support', /\bwindows\b|\boutlook\b/],
      ['cat-socc-remote-access', /\bvpn\b|remote access/],
      ['cat-socc-software-request', /install (a |an )?(software|app|application)|remove (software|app)|software (installation|removal|version|configuration)/],
      ['cat-socc-printer-peripheral', /scanner|peripheral|usb device|external monitor|display black|keyboard|mouse|print (job )?(stalled|queue stuck)|paper jam/],
      ['cat-socc-endpoint-health', /\bcpu\b|কম্পিউটার.*স্লো|ডিস্ক|মেমোরি|disk (space|full)|out of (disk|storage)|system memory|\b(?:application|app) (?:is )?(not responding|stopped)|background service/],
    ].find(([id,pattern])=>has(id)&&pattern.test(s));
    if(officeReview)return {categoryId:officeReview[0],title:s.slice(0,80),fields:{}};
    const enterprise = [
      ['cat-socc-files', /shared folder|department folder|folder access|শেয়ার|ফোল্ডার/],
      ['cat-socc-mail', /\b(?:emails?|inbox)\b|send (an? )?mail|receiv(e|ing) mail|ইমেইল|মেইল|ইনবক্স/],
      ['cat-socc-directory', /password|locked|unlock|log ?in|sign ?in|পাসওয়ার্ড|লক/],
    ].find(([id,pattern])=>has(id)&&pattern.test(s));
    if(enterprise) return {categoryId:enterprise[0],title:s.slice(0,80),fields:{}};
    if (/প্রিন্ট|printer|\bprint\b|toner|paper jam/.test(s)) {
      return inferShortcutPreset('printer', categories);
    }
    if (/ওয়াই-ফাই|ওয়াইফাই|wifi|wi-fi|wireless/.test(s)) {
      return inferShortcutPreset('wifi', categories);
    }
    if (/ইন্টারনেট|নেট|internet|dns|vpn|website|network|net slow/.test(s)) {
      return inferShortcutPreset('internet', categories);
    }
    if (/ইমেইল|মেইল|আউটলুক|email|outlook|mail|inbox/.test(s)) {
      return inferShortcutPreset('email', categories);
    }
    const equipment = [
      [/ল্যাপটপ|\blaptop\b/, 'Laptop'],
      [/মনিটর|\bmonitor\b/, 'Monitor'],
      [/ডকিং|\bdock(?:ing)?\b/, 'Docking Station'],
      [/নিরাপত্তা চাবি|security key/, 'Security Key'],
    ].find(([pattern]) => pattern.test(s))?.[1];
    if (equipment && /ফেরত|জমা|\breturn\b|hand back|give back/.test(s)) {
      const preset = inferShortcutPreset('return-equipment', categories);
      return { ...preset, fields: { ...preset.fields, equipmentType: equipment } };
    }
    if (equipment && /নতুন|দরকার|চাই|\bneed\b|\bnew\b|\brequest\b/.test(s)) {
      const preset = inferShortcutPreset('request-equipment', categories);
      return { ...preset, fields: { ...preset.fields, equipmentType: equipment } };
    }
    if (/কিবোর্ড|কীবোর্ড|\bkeyboard\b/.test(s)) {
      const preset = inferShortcutPreset('computer', categories);
      return { ...preset, fields: { ...preset.fields, impactedSystems: 'Keyboard' } };
    }
    if (/পাসওয়ার্ড|লক|অ্যাক্সেস|password|locked|unlock|sign in|log in|login|folder access|permission/.test(s)) {
      if (has('cat-synthetic-self-unlock') && /unlock|locked|লক/.test(s)) {
        return inferShortcutPreset('password', categories);
      }
      return {
        categoryId: 'cat-ad-account',
        title: s.slice(0, 80),
        fields: { targetAdGroup: 'Office account / shared resource', businessJustification: 'Required for daily office work' },
      };
    }
    return inferShortcutPreset('computer', categories);
  }

  function formatWaitingTime(isoDate) {
    const diffMs = Math.max(0, Date.now() - Date.parse(isoDate || ''));
    if (!Number.isFinite(diffMs)) return '';
    const mins = Math.floor(diffMs / 60000);
    if (mins < 1) return currentLang === 'bn' ? 'এইমাত্র' : 'Just now';
    if (mins < 60) return currentLang === 'bn' ? `${mins} মিনিট আগে` : `${mins}m ago`;
    const hrs = Math.floor(mins / 60);
    if (hrs < 24) return currentLang === 'bn' ? `${hrs} ঘণ্টা আগে` : `${hrs}h ago`;
    const days = Math.floor(hrs / 24);
    return currentLang === 'bn' ? `${days} দিন আগে` : `${days}d ago`;
  }

  window.AIIT_I18N = {
    get lang() {
      return currentLang;
    },
    setLang(next) {
      currentLang = next === 'bn' ? 'bn' : 'en';
      try {
        localStorage.setItem(STORAGE_KEY, currentLang);
      } catch {
        // Ignore storage write errors in restricted browsing modes
      }
      if (typeof document !== 'undefined' && document.documentElement) {
        document.documentElement.lang = currentLang;
      }
      return currentLang;
    },
    t,
    statusInfo,
    categoryInfo,
    fieldHint,
    eventLabel,
    friendlyError,
    inferShortcutPreset,
    inferCategoryFromFreeText,
    formatWaitingTime,
  };

  if (typeof document !== 'undefined' && document.documentElement) {
    document.documentElement.lang = currentLang;
  }
})();
