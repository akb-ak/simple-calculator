/**
 * CCEA subject catalogue — complete as of the official CCEA qualification list.
 *
 * `tiered: true` => the subject is examined at Foundation / Higher tier and the
 * UI shows a tier toggle. Tier affects which flashcards / spec content apply.
 *
 * `papersUrl` points at CCEA's official past-paper area for the subject. We do
 * NOT bundle CCEA copyright PDFs; each subject opens straight to the correct
 * official listing so the user downloads the specific paper + mark scheme they
 * need (standard English-medium, not MV/Irish).
 */

export const LEVELS = ['GCSE', 'A-level'];

const CCEA_GCSE = 'https://ccea.org.uk/key-stage-4/gcse/subjects';
const CCEA_GCE  = 'https://ccea.org.uk/post-16/gce/subjects';

export const CCEA_SUBJECTS = {
  GCSE: [
    // A
    { name: 'Agriculture and Land Use',               tiered: false, papersUrl: CCEA_GCSE + '/gcse-agriculture-and-land-use-2019' },
    { name: 'Art and Design',                         tiered: false, papersUrl: CCEA_GCSE + '/gcse-art-and-design-2017' },
    // B
    { name: 'Biology',                                tiered: true,  papersUrl: CCEA_GCSE + '/gcse-biology-2017' },
    { name: 'Business and Communication Systems',     tiered: false, papersUrl: CCEA_GCSE + '/gcse-business-and-communication-systems-2017' },
    { name: 'Business Studies',                       tiered: false, papersUrl: CCEA_GCSE + '/gcse-business-studies-2017' },
    // C
    { name: 'Chemistry',                              tiered: true,  papersUrl: CCEA_GCSE + '/gcse-chemistry-2017' },
    { name: 'Construction and the Built Environment', tiered: false, papersUrl: CCEA_GCSE + '/gcse-construction-and-built-environment-2017' },
    { name: 'Contemporary Crafts',                    tiered: false, papersUrl: CCEA_GCSE + '/gcse-contemporary-crafts-2017' },
    // D
    { name: 'Digital Technology',                     tiered: false, papersUrl: CCEA_GCSE + '/gcse-digital-technology-2017' },
    { name: 'Drama',                                  tiered: false, papersUrl: CCEA_GCSE + '/gcse-drama-2017' },
    // E
    { name: 'Economics',                              tiered: false, papersUrl: CCEA_GCSE + '/gcse-economics-2017' },
    { name: 'Engineering and Manufacturing',          tiered: false, papersUrl: CCEA_GCSE + '/gcse-engineering-and-manufacturing-2017' },
    { name: 'English Language',                       tiered: false, papersUrl: CCEA_GCSE + '/gcse-english-language-2017' },
    { name: 'English Literature',                     tiered: false, papersUrl: CCEA_GCSE + '/gcse-english-literature-2017' },
    // F
    { name: 'French',                                 tiered: true,  papersUrl: CCEA_GCSE + '/gcse-french-2017' },
    { name: 'Further Mathematics',                    tiered: false, papersUrl: CCEA_GCSE + '/gcse-further-mathematics-2017' },
    // G
    { name: 'Gaeilge',                                tiered: true,  papersUrl: CCEA_GCSE + '/gcse-gaeilge-2017' },
    { name: 'Geography',                              tiered: false, papersUrl: CCEA_GCSE + '/gcse-geography-2017' },
    { name: 'German',                                 tiered: true,  papersUrl: CCEA_GCSE + '/gcse-german-2017' },
    { name: 'Government and Politics',                tiered: false, papersUrl: CCEA_GCSE + '/gcse-government-and-politics-2017' },
    // H
    { name: 'Health and Social Care',                 tiered: false, papersUrl: CCEA_GCSE + '/gcse-health-and-social-care-2017' },
    { name: 'History',                                tiered: false, papersUrl: CCEA_GCSE + '/gcse-history-2017' },
    { name: 'Home Economics: Child Development',      tiered: false, papersUrl: CCEA_GCSE + '/gcse-child-development-2017' },
    { name: 'Home Economics: Food and Nutrition',     tiered: false, papersUrl: CCEA_GCSE + '/gcse-food-and-nutrition-2017' },
    { name: 'Hospitality',                            tiered: false, papersUrl: CCEA_GCSE + '/gcse-hospitality-2017' },
    // I
    { name: 'Irish',                                  tiered: true,  papersUrl: CCEA_GCSE + '/gcse-irish-2017' },
    // L
    { name: 'Learning for Life and Work',             tiered: false, papersUrl: CCEA_GCSE + '/gcse-learning-for-life-and-work-2017' },
    { name: 'Leisure, Travel and Tourism',            tiered: false, papersUrl: CCEA_GCSE + '/gcse-leisure-travel-and-tourism-2017' },
    // M
    { name: 'Mathematics',                            tiered: true,  papersUrl: CCEA_GCSE + '/gcse-mathematics-2017' },
    { name: 'Motor Vehicle and Road User Studies',    tiered: false, papersUrl: CCEA_GCSE + '/gcse-motor-vehicle-and-road-user-studies-2017' },
    { name: 'Moving Image Arts',                      tiered: false, papersUrl: CCEA_GCSE + '/gcse-moving-image-arts-2017' },
    { name: 'Music',                                  tiered: false, papersUrl: CCEA_GCSE + '/gcse-music-2017' },
    // P
    { name: 'Physical Education',                     tiered: false, papersUrl: CCEA_GCSE + '/gcse-physical-education-2017' },
    { name: 'Physics',                                tiered: true,  papersUrl: CCEA_GCSE + '/gcse-physics-2017' },
    // R
    { name: 'Religious Studies',                      tiered: false, papersUrl: CCEA_GCSE + '/gcse-religious-studies-2017' },
    // S
    { name: 'Science: Double Award',                  tiered: true,  papersUrl: CCEA_GCSE + '/gcse-double-award-science-2017' },
    { name: 'Science: Single Award',                  tiered: true,  papersUrl: CCEA_GCSE + '/gcse-single-award-science-2017' },
    { name: 'Spanish',                                tiered: true,  papersUrl: CCEA_GCSE + '/gcse-spanish-2017' },
    { name: 'Statistics',                             tiered: false, papersUrl: CCEA_GCSE + '/gcse-statistics-2017' },
    // T
    { name: 'Technology and Design',                  tiered: false, papersUrl: CCEA_GCSE + '/gcse-technology-and-design-2017' },
  ],

  'A-level': [
    // A
    { name: 'Art and Design',                                tiered: false, papersUrl: CCEA_GCE + '/gce-art-and-design-2016' },
    // B
    { name: 'Biology',                                       tiered: false, papersUrl: CCEA_GCE + '/gce-biology-2016' },
    { name: 'Business Studies',                              tiered: false, papersUrl: CCEA_GCE + '/gce-business-studies-2016' },
    // C
    { name: 'Chemistry',                                     tiered: false, papersUrl: CCEA_GCE + '/gce-chemistry-2016' },
    // D
    { name: 'Digital Technology',                            tiered: false, papersUrl: CCEA_GCE + '/gce-digital-technology-2016' },
    // E
    { name: 'Economics',                                     tiered: false, papersUrl: CCEA_GCE + '/gce-economics-2016' },
    { name: 'English Literature',                            tiered: false, papersUrl: CCEA_GCE + '/gce-english-literature-2016' },
    { name: 'Environmental Technology',                      tiered: false, papersUrl: CCEA_GCE + '/gce-environmental-technology-2016' },
    // F
    { name: 'French',                                        tiered: false, papersUrl: CCEA_GCE + '/gce-french-2016' },
    { name: 'Further Mathematics',                           tiered: false, papersUrl: CCEA_GCE + '/gce-further-mathematics-2018' },
    // G
    { name: 'Geography',                                     tiered: false, papersUrl: CCEA_GCE + '/gce-geography-2018' },
    { name: 'German',                                        tiered: false, papersUrl: CCEA_GCE + '/gce-german-2016' },
    { name: 'Government and Politics',                       tiered: false, papersUrl: CCEA_GCE + '/gce-government-and-politics-2016' },
    // H
    { name: 'Health and Social Care',                        tiered: false, papersUrl: CCEA_GCE + '/gce-health-and-social-care-2016' },
    { name: 'History',                                       tiered: false, papersUrl: CCEA_GCE + '/gce-history-2019' },
    // I
    { name: 'Irish',                                         tiered: false, papersUrl: CCEA_GCE + '/gce-irish-2016' },
    // L
    { name: 'Life and Health Sciences',                      tiered: false, papersUrl: CCEA_GCE + '/gce-life-and-health-sciences-2016' },
    // M
    { name: 'Mathematics',                                   tiered: false, papersUrl: CCEA_GCE + '/gce-mathematics-2018' },
    { name: 'Moving Image Arts',                             tiered: false, papersUrl: CCEA_GCE + '/gce-moving-image-arts-2016' },
    { name: 'Music',                                         tiered: false, papersUrl: CCEA_GCE + '/gce-music-2016' },
    // N
    { name: 'Nutrition and Food Science',                    tiered: false, papersUrl: CCEA_GCE + '/gce-nutrition-and-food-science-2016' },
    // P
    { name: 'Performing Arts',                               tiered: false, papersUrl: CCEA_GCE + '/gce-performing-arts-2016' },
    { name: 'Physics',                                       tiered: false, papersUrl: CCEA_GCE + '/gce-physics-2016' },
    { name: 'Professional Business Services',                tiered: false, papersUrl: CCEA_GCE + '/gce-professional-business-services-2023' },
    // R
    { name: 'Religious Studies',                             tiered: false, papersUrl: CCEA_GCE + '/gce-religious-studies-2016' },
    // S
    { name: 'Software Systems Development',                  tiered: false, papersUrl: CCEA_GCE + '/gce-software-systems-development-2016' },
    { name: 'Spanish',                                       tiered: false, papersUrl: CCEA_GCE + '/gce-spanish-2016' },
    { name: 'Sports Science and the Active Leisure Industry',tiered: false, papersUrl: CCEA_GCE + '/gce-sports-science-2016' },
    // T
    { name: 'Technology and Design',                         tiered: false, papersUrl: CCEA_GCE + '/gce-technology-and-design-2016' },
  ],
};

export const TIERS = ['Foundation', 'Higher'];

// Science: Double Award is examined across three sciences. Students study any
// of them independently; library content is tagged with which science it belongs
// to so a Double Award student only ever sees their relevant cards/papers.
export const DA_SUBJECT  = 'Science: Double Award';
export const DA_SCIENCES = ['Biology', 'Chemistry', 'Physics'];
export const isDoubleAward = (name) => name === DA_SUBJECT;

export function findCatalogSubject(level, name) {
  return (CCEA_SUBJECTS[level] || []).find((s) => s.name === name) || null;
}
