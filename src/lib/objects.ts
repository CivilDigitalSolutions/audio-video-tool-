export const PERSON = 'person';

/** Everything the detector knows, by its own name, with the name shown and where it is listed. */
const GROUPS: [string, Record<string, string>][] = [
  ['People and animals', {
    person: 'People', bird: 'Bird', cat: 'Cat', dog: 'Dog', horse: 'Horse', sheep: 'Sheep', cow: 'Cow', elephant: 'Elephant', bear: 'Bear',
    zebra: 'Zebra', giraffe: 'Giraffe',
  }],
  ['Vehicles', {
    bicycle: 'Bicycle', car: 'Car', motorcycle: 'Motorbike', bus: 'Bus', truck: 'Lorry or van', train: 'Train', boat: 'Boat', airplane: 'Aeroplane',
  }],
  ['Bags and belongings', {
    backpack: 'Backpack', handbag: 'Handbag', suitcase: 'Suitcase', umbrella: 'Umbrella', tie: 'Tie', 'cell phone': 'Mobile phone', laptop: 'Laptop',
    book: 'Book', scissors: 'Scissors', 'teddy bear': 'Teddy bear', 'hair drier': 'Hair dryer', toothbrush: 'Toothbrush',
  }],
  ['Food and drink', {
    banana: 'Banana', apple: 'Apple', orange: 'Orange', broccoli: 'Broccoli', carrot: 'Carrot', sandwich: 'Sandwich', 'hot dog': 'Hot dog',
    pizza: 'Pizza', donut: 'Doughnut', cake: 'Cake', bottle: 'Bottle', 'wine glass': 'Wine glass', cup: 'Cup', fork: 'Fork', knife: 'Knife',
    spoon: 'Spoon', bowl: 'Bowl',
  }],
  ['Furniture and appliances', {
    chair: 'Chair', couch: 'Sofa', bed: 'Bed', 'dining table': 'Dining table', toilet: 'Toilet', 'potted plant': 'Potted plant', vase: 'Vase',
    clock: 'Clock', tv: 'TV or monitor', mouse: 'Computer mouse', remote: 'Remote control', keyboard: 'Keyboard', microwave: 'Microwave', oven: 'Oven',
    toaster: 'Toaster', sink: 'Sink', refrigerator: 'Fridge',
  }],
  ['Street and sport', {
    'traffic light': 'Traffic light', 'fire hydrant': 'Fire hydrant', 'stop sign': 'Stop sign', 'parking meter': 'Parking meter', bench: 'Bench',
    skateboard: 'Skateboard', 'sports ball': 'Ball', 'baseball bat': 'Baseball bat', 'baseball glove': 'Baseball glove', 'tennis racket': 'Tennis racket',
    frisbee: 'Frisbee', kite: 'Kite', skis: 'Skis', snowboard: 'Snowboard', surfboard: 'Surfboard',
  }],
];

export const OBJECT_GROUPS = GROUPS.map(([name, items]) => ({ name, items: Object.entries(items).map(([id, label]) => ({ id, label })) }));

const NAMES = new Map(OBJECT_GROUPS.flatMap((g) => g.items.map((i) => [i.id, i.label] as const)));

export const objectName = (id: string) => NAMES.get(id) ?? id;

/** "People, Car, Backpack", in the order they are listed on screen. */
export const objectNames = (ids: string[]) => [...NAMES].filter(([id]) => ids.includes(id)).map(([, label]) => label).join(', ');

/** "people", "objects" or "people and objects". */
export function soughtAfter(ids: string[]): string {
  if (!ids.includes(PERSON)) return 'objects';
  return ids.length > 1 ? 'people and objects' : 'people';
}
