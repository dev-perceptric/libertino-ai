// Ready-made ways to make common things. The assistant reads one and follows it with the studio's own tools.

export type Recipe = { id: string; title: string; about: string; asks: string[]; steps: string[] };

const PRICE_FIRST = 'Add up the price with check_price, tell the person the total, and go on once they agree.';

export const RECIPES: Recipe[] = [
  {
    id: 'product_photos',
    title: 'Product photos',
    about: 'A set of clean and lifestyle photos from one ordinary picture of a product.',
    asks: ['a photo of the product (import_file)', 'where the photos will be used', 'the mood or colors they like'],
    steps: [
      'Bring in the product photo with import_file.',
      'Plan four pictures: one on a plain light background, one close-up of a detail, and two in places where the product would really be used.',
      PRICE_FIRST,
      'Make each one with make_image, always passing the product photo in references and asking for the product’s shape, label and colors to stay exactly the same.',
      'Show all four and offer to change any of them. Use the best one as a reference when making more, so the set matches.',
    ],
  },
  {
    id: 'product_ad',
    title: 'Product ad',
    about: 'A 15 to 20 second vertical ad with a voiceover, music and captions.',
    asks: ['a photo of the product (import_file)', 'what it does and who it is for', 'what people should do after watching'],
    steps: [
      'Write a voiceover of about 40 words: the problem, the product, one real benefit, and what to do next. Only use claims the person gave you. Let them read it first.',
      'Plan three or four shots of 4 to 6 seconds at 9:16.',
      PRICE_FIRST,
      'Make the first frame of each shot with make_image at 9:16, passing the product photo in references.',
      'Turn each picture into a clip with make_video, using it as first_frame and describing one simple movement.',
      'Make the voiceover with make_voice and a short instrumental with make_song.',
      'Put it together with edit_video: shape 9:16, the voiceover, the music at about 0.3, and captions "auto".',
    ],
  },
  {
    id: 'short_film',
    title: 'Short film',
    about: 'A film of several scenes with the same characters from start to end.',
    asks: ['the idea', 'how long it should be', 'the look they like'],
    steps: [
      'Write a short outline with one line per shot, and let the person change it.',
      PRICE_FIRST,
      'Make one portrait of each main character with make_image. These are used as references in every later picture, so people keep the same face and clothes.',
      'Make the first frame of each shot with make_image, passing the characters in references and repeating the same words for the light, lens and colors.',
      'Turn each into a clip with make_video. When one shot carries straight on from another, take the end of the first with take_frame and use it as the next first_frame.',
      'Add narration with make_voice and music with make_song when the film calls for them.',
      'Join everything with edit_video at 16:9, with "crossfade" where time passes and "cut" elsewhere.',
    ],
  },
  {
    id: 'talking_video',
    title: 'Talking presenter',
    about: 'A made-up presenter who says your words to the camera.',
    asks: ['the words', 'what the presenter should be like', 'where it will be posted'],
    steps: [
      'Use a made-up person, or the person’s own photo of themselves. Don’t make somebody else speak without their permission.',
      PRICE_FIRST,
      'Make the presenter with make_image, facing the camera with the face clearly visible.',
      'Make the words with make_voice.',
      'Make the video with make_video and the model heygen/avatar-iv, with the picture in references and the sound in voice.',
      'Add captions with edit_video and captions "auto".',
    ],
  },
  {
    id: 'narrated_story',
    title: 'Narrated story',
    about: 'A story read aloud over illustrations, for a channel, a class or bedtime.',
    asks: ['the story or its idea', 'the kind of illustrations they like', 'the language'],
    steps: [
      'Write or tidy the story, and split it into six to ten short scenes.',
      PRICE_FIRST,
      'Make one illustration first and agree on its style. Pass it in references for all the others.',
      'Make the narration with make_voice as one recording, choosing a voice that speaks the language.',
      'Use listen on the recording to find when each scene starts.',
      'Join the illustrations with edit_video, giving each picture the seconds of its scene, with join "crossfade", the narration, soft music at about 0.2, and captions "auto".',
    ],
  },
];

export const recipeText = (recipe: Recipe): string =>
  [`${recipe.title}. ${recipe.about}`, `Ask for: ${recipe.asks.join('; ')}.`, ...recipe.steps.map((step, i) => `${i + 1}. ${step}`)].join('\n');
