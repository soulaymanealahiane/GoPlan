// Reviewed public evidence. Observations and forecasts are deliberately distinct.
// Updating this file updates both the agent context and the visible source cards.
export const EVIDENCE_REVIEWED = "2026-09-20";
export const AXES = {
  personalFit: "Your answers",
  industryGrowth: "Industry outlook",
  jobMarket: "Job market",
  aiExposure: "Working with AI",
  entrepreneurship: "Entrepreneurship",
  academicFit: "Academic fit",
};
export const EVIDENCE = [
  {
    id: "ilo-genai-2025",
    title: "ILO · Generative AI and jobs",
    date: "2025-05-20",
    scope: "Global; task exposure, not observed job losses",
    url: "https://www.ilo.org/publications/generative-ai-and-jobs-2025-update",
    facts:
      "About one quarter of workers are in occupations with some GenAI exposure. Most affected jobs are expected to change rather than disappear. Media and web tasks have rising exposure. No industry is guaranteed to be protected from automation.",
    limits:
      "An exposure study cannot predict whether an individual graduate will find a job.",
  },
  {
    id: "wef-jobs-2025",
    title: "World Economic Forum · Future of Jobs",
    date: "2025-01-07",
    scope: "Global employer expectations for 2025–2030",
    url: "https://www.weforum.org/publications/the-future-of-jobs-report-2025/digest/",
    facts:
      "Surveyed employers expect demand growth in data, AI, software, cybersecurity, renewable energy, environmental engineering, care and education. Analytical thinking, adaptability and collaboration remain important alongside technical skills.",
    limits:
      "Employer forecasts are not Moroccan vacancy counts or guaranteed outcomes. AUI degrees do not automatically qualify a student for regulated health professions.",
  },
  {
    id: "ita-digital-morocco-2025",
    title: "US International Trade Administration · Morocco digital economy",
    date: "2025-07-31",
    scope: "Morocco; sector opportunities and barriers",
    url: "https://www.trade.gov/country-commercial-guides/morocco-digital-economy",
    facts:
      "Identifies opportunities in cloud, AI, cybersecurity, fintech, healthtech, climate tech and agritech, and skill gaps in data science and software. Morocco Digital 2030 supports digital talent and startups. Financing, administration and connectivity remain obstacles.",
    limits:
      "Policy ambition and market opportunities do not establish a growth rate, startup success rate or open internship.",
  },
  {
    id: "hcp-employment-2026q1",
    title: "HCP · Morocco labour market, Q1 2026",
    date: "2026-Q1",
    scope: "Morocco; observed employment structure",
    url: "https://www.hcp.ma/file/248074/",
    facts:
      "Services account for a large share of paid employment. The report also distinguishes agriculture, industry and construction. Its employment totals describe the whole economy, not demand for a particular university major.",
    limits:
      "Sector size is not a forecast of graduate hiring. Do not invent major-specific employment probabilities.",
  },
  {
    id: "wb-morocco-2025",
    title: "World Bank · Morocco business environment",
    date: "2025",
    scope: "Morocco; macroeconomic and business conditions",
    url: "https://www.worldbank.org/en/country/morocco/publication/morocco-economic-monitor-prioritizing-reforms-to-boost-the-business-environment-winter-2025",
    facts:
      "Job creation remains a challenge despite improving urban employment. Business-environment reforms and private-sector development matter for employment.",
    limits:
      "Macroeconomic improvement is not evidence that a specific company is recruiting.",
  },
  {
    id: "aui-international",
    title: "AUI · International experience",
    date: "Reviewed 2026-09-20",
    scope: "AUI international study routes",
    url: "https://aui.ma/international-experience",
    facts:
      "AUI provides study-abroad opportunities. Use the supplied partner records for candidate destinations and consult the official OIP portal for current availability and equivalencies.",
    limits:
      "A partner listing is not a guarantee of nomination, a place, funding or course equivalency.",
  },
  {
    id: "aui-oip",
    title: "AUI · Partner and equivalency portal",
    date: "Reviewed 2026-09-20",
    scope: "AUI Office of International Programs",
    url: "https://oip-exchange.aui.ma/",
    facts:
      "The official portal supports exploring partner universities and course equivalencies. This demo uses the sourced local destination records; it does not query the portal live on every request.",
    limits:
      "Confirm the applicable call, language requirements, nomination and courses with OIP.",
  },
];
export const evidenceFor = (ids) =>
  EVIDENCE.filter((s) => (ids || []).includes(s.id));
