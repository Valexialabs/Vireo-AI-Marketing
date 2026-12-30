// Ready starts per kind of business. Everything a playbook makes is a draft: nothing is shown to customers until a person switches it on.
export interface Playbook {
  id: string;
  label: string;
  text: string;
  /** Sells things from a catalogue, so stock, feeds and prices matter. */
  sells: boolean;
  /** Customers come back often enough for a points program. */
  repeats: boolean;
  form: { name: string; title: string; intro: string; button: string; thanks: string; fields: { label: string; type: string; required?: boolean; options?: string[] }[] };
  survey: string;
  offer: { code: string; name: string; kind: "percent" | "amount"; value: number } | null;
  email: { name: string; subject_a: string; subject_b: string; body: string };
  posts: { day: number; channel: string; text: string }[];
  plan: { day: number; type: string; title: string; brief: string }[];
}

export const PLAYBOOKS: Playbook[] = [
  {
    id: "shop", label: "Online shop", text: "You sell products and ship them", sells: true, repeats: true,
    form: { name: "Welcome offer", title: "Get 10% off your first order", intro: "Leave your email address and we'll show you your code.", button: "Show my code", thanks: "Welcome! Use this code when you check out.", fields: [{ label: "What are you looking for?", type: "text" }] },
    survey: "How likely are you to recommend our shop to a friend?",
    offer: { code: "WELCOME10", name: "Welcome offer", kind: "percent", value: 10 },
    email: { name: "Welcome email", subject_a: "Welcome, here is your 10% off", subject_b: "Three favourites to start with", body: "Hi {name},\n\nThank you for joining us. Your code WELCOME10 takes 10% off your first order.\n\nNot sure where to start? [Name your three best sellers and why people like them.]\n\nQuestions? Just reply to this email." },
    posts: [
      { day: 1, channel: "instagram", text: "Meet our best seller: [product]. [One sentence on what makes it special.]\n\n#[yourniche]" },
      { day: 3, channel: "facebook", text: "What our customers say about [product]: \"[quote from a real review]\"" },
      { day: 6, channel: "tiktok", text: "Packing your orders today 📦 [show one order from shelf to box]" },
      { day: 9, channel: "pinterest", text: "[Product] in a real home: [room, style and colour]. Save this idea for later." },
    ],
    plan: [{ day: 5, type: "article", title: "Buying guide: how to choose [product type]", brief: "Answer the five questions customers ask before they buy. Link to the matching products." }, { day: 12, type: "page", title: "Best sellers page", brief: "The ten products that sell most, each with one reason to buy and a review." }, { day: 20, type: "email", title: "Second order email", brief: "For people who bought once: what goes well with their order." }],
  },
  {
    id: "restaurant", label: "Restaurant or café", text: "Guests visit you or order food", sells: false, repeats: true,
    form: { name: "Table request", title: "Book a table", intro: "Tell us when you'd like to come. We'll confirm by email.", button: "Send request", thanks: "Thank you! We'll confirm your table soon.", fields: [{ label: "Date and time", type: "text", required: true }, { label: "How many people?", type: "choice", required: true, options: ["1-2", "3-4", "5-8", "More than 8"] }, { label: "Phone number", type: "phone" }, { label: "Allergies or wishes", type: "long_text" }] },
    survey: "How likely are you to recommend us to a friend?",
    offer: { code: "LUNCH5", name: "Weekday lunch", kind: "amount", value: 5 },
    email: { name: "This month's menu", subject_a: "New on the menu this month", subject_b: "Your table is waiting", body: "Hi {name},\n\nThis month we cook with [season's ingredient]. New on the menu:\n\n- [Dish 1]\n- [Dish 2]\n\nBook your table with the link below." },
    posts: [
      { day: 1, channel: "instagram", text: "Fresh from the kitchen: [dish]. Available until [day].\n\n#[yourcity]food" },
      { day: 3, channel: "google_business", text: "New this week: [dish] for [price]. Open today until [time]. Book a table online." },
      { day: 5, channel: "tiktok", text: "How we make [dish] in 20 seconds 👩‍🍳" },
      { day: 8, channel: "facebook", text: "We still have tables on [day]. Who are you bringing?" },
    ],
    plan: [{ day: 4, type: "page", title: "Menu page with prices", brief: "Real text, not a photo, so Google and AI assistants can read it. Mark allergies." }, { day: 10, type: "page", title: "Groups and parties page", brief: "For how many people, what it costs, and how to ask for a date." }, { day: 18, type: "email", title: "Come back email", brief: "For guests who have not visited for two months." }],
  },
  {
    id: "services", label: "Local service", text: "Salon, clinic, repairs, cleaning, trades", sells: false, repeats: true,
    form: { name: "Free quote", title: "Ask for a free quote", intro: "Tell us what you need. We'll answer within one working day.", button: "Ask for a quote", thanks: "Thank you! We'll get back to you within one working day.", fields: [{ label: "What do you need help with?", type: "long_text", required: true }, { label: "Phone number", type: "phone" }, { label: "Postcode or city", type: "text", required: true }, { label: "When?", type: "choice", options: ["As soon as possible", "This month", "I'm just looking"] }] },
    survey: "How likely are you to recommend us to a neighbour or friend?",
    offer: { code: "FIRSTVISIT", name: "First visit", kind: "percent", value: 10 },
    email: { name: "Time for your next visit", subject_a: "Time for your next visit?", subject_b: "We kept a spot for you", body: "Hi {name},\n\nIt has been a while since we saw you. [Say why now is a good time, for example a yearly check.]\n\nPick a moment with the link below." },
    posts: [
      { day: 1, channel: "google_business", text: "We have open spots this week for [service]. Ask for a free quote online." },
      { day: 3, channel: "facebook", text: "Before and after: [job] in [city]. Finished in [time]." },
      { day: 7, channel: "instagram", text: "Tip from our team: [one thing people can do themselves].\n\n#[yourcity]" },
      { day: 10, channel: "facebook", text: "What does [service] cost? It depends on [two things]. Here is an example: [example]." },
    ],
    plan: [{ day: 4, type: "page", title: "[Service] in [city]", brief: "One page per service and city: what you do, what it costs, how fast, and photos of real work." }, { day: 11, type: "article", title: "What does [service] cost?", brief: "Give real price ranges and what changes the price." }, { day: 18, type: "page", title: "Reviews page", brief: "Show what customers say, and link to your review page." }],
  },
  {
    id: "software", label: "Software or app", text: "People sign up and pay every month", sells: false, repeats: false,
    form: { name: "Demo request", title: "See it with your own data", intro: "Tell us a little about your team. We'll show you the part that matters to you.", button: "Ask for a demo", thanks: "Thank you! We'll email you to pick a time.", fields: [{ label: "Company", type: "text", required: true }, { label: "Team size", type: "choice", options: ["1-10", "11-50", "51-200", "More than 200"] }, { label: "What do you want to solve?", type: "long_text", required: true }] },
    survey: "How likely are you to recommend our product to a colleague?",
    offer: null,
    email: { name: "First steps", subject_a: "Your first result in 5 minutes", subject_b: "Start with this one thing", body: "Hi {name},\n\nMost people get their first result like this:\n\n1. [First step]\n2. [Second step]\n3. [Third step]\n\nStuck? Reply to this email and a person will help." },
    posts: [
      { day: 1, channel: "linkedin", text: "The problem we hear most from [job title]s: [problem].\n\nHere is how one team solved it: [real example]." },
      { day: 4, channel: "x", text: "[Task] used to take [time]. Now it takes [time]. Here is how:" },
      { day: 7, channel: "linkedin", text: "New: [feature]. It helps you [result] without [annoying step]." },
      { day: 11, channel: "linkedin", text: "One thing we got wrong this month, and what we changed: [lesson]." },
    ],
    plan: [{ day: 5, type: "page", title: "[Your product] compared with [alternative]", brief: "Be honest about who each one is for. Buyers and AI assistants read these pages." }, { day: 12, type: "article", title: "How to [job your product does]", brief: "Teach the job first; show the product as one way to do it." }, { day: 20, type: "page", title: "Customer story", brief: "Problem, what they did, result in numbers the customer approved." }],
  },
  {
    id: "agency", label: "Agency or consultant", text: "You sell projects and advice", sells: false, repeats: false,
    form: { name: "Project request", title: "Tell us about your project", intro: "Five questions, two minutes. We'll tell you honestly if we can help.", button: "Send", thanks: "Thank you! We read every request and answer within two working days.", fields: [{ label: "Company and website", type: "text", required: true }, { label: "What should change?", type: "long_text", required: true }, { label: "Budget", type: "choice", options: ["Less than $5,000", "$5,000 to $20,000", "More than $20,000", "Not sure yet"] }, { label: "When do you want to start?", type: "choice", options: ["Now", "In 1 to 3 months", "Later"] }] },
    survey: "How likely are you to recommend working with us?",
    offer: null,
    email: { name: "A useful idea", subject_a: "One idea you can use this week", subject_b: "What we learned from our last project", body: "Hi {name},\n\nIn our last project we learned: [lesson].\n\nYou can try it yourself: [three short steps].\n\nWant us to look at yours? Use the link below." },
    posts: [
      { day: 1, channel: "linkedin", text: "What we learned from [project]: [lesson].\n\nThree things you can copy: [1], [2], [3]." },
      { day: 5, channel: "linkedin", text: "A client asked us: \"[question]\". Our honest answer: [answer]." },
      { day: 9, channel: "linkedin", text: "You do not need an agency for this: [task]. Do it yourself like this: [steps]." },
      { day: 13, channel: "x", text: "Most [audience] get [topic] wrong. The fix is boring: [fix]." },
    ],
    plan: [{ day: 6, type: "page", title: "Case study: [client]", brief: "Start with the result. Then the problem, what you did, and a quote the client approved." }, { day: 13, type: "article", title: "What does [service] cost, and why?", brief: "Give ranges and explain them. It filters the wrong requests." }, { day: 20, type: "page", title: "How we work", brief: "The steps from first call to result, and what you need from the client." }],
  },
  {
    id: "courses", label: "Courses, events or non-profit", text: "People register, attend or donate", sells: false, repeats: false,
    form: { name: "Registration", title: "Save your place", intro: "Leave your details and we'll send you everything you need.", button: "Save my place", thanks: "You're on the list! Look for our email.", fields: [{ label: "Which date or program?", type: "text", required: true }, { label: "What do you hope to get out of it?", type: "long_text" }, { label: "How did you hear about us?", type: "choice", options: ["A friend", "Social media", "Search", "Somewhere else"] }] },
    survey: "How likely are you to recommend this to a friend?",
    offer: { code: "EARLYBIRD", name: "Early bird", kind: "percent", value: 15 },
    email: { name: "Registration is open", subject_a: "Registration is open", subject_b: "Is this for you?", body: "Hi {name},\n\n[Program] starts on [date]. It is for you if:\n\n- [Reason 1]\n- [Reason 2]\n\nPlaces are limited to [number], so everyone gets attention." },
    posts: [
      { day: 1, channel: "facebook", text: "Registration for [program] is open. It starts on [date]." },
      { day: 4, channel: "instagram", text: "What will you learn? [Three short points]\n\n#[yourtopic]" },
      { day: 8, channel: "linkedin", text: "[Name of a teacher or volunteer] on why they do this: \"[real quote]\"" },
      { day: 12, channel: "facebook", text: "Last week: a few places are left for [program]. Questions? Ask them below." },
    ],
    plan: [{ day: 3, type: "page", title: "[Program] page", brief: "For whom, when, what it costs, what you get, and who teaches." }, { day: 10, type: "article", title: "Questions people ask before they join", brief: "Collect them from emails and calls. Answer each in three sentences." }, { day: 17, type: "email", title: "Reminder for people who looked but did not register", brief: "Answer the most common doubt." }],
  },
];
