const DAY_ORDER = ['monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday', 'sunday'];

const DAY_NAMES = {
  monday: 'Понедельник',
  tuesday: 'Вторник',
  wednesday: 'Среда',
  thursday: 'Четверг',
  friday: 'Пятница',
  saturday: 'Суббота',
  sunday: 'Воскресенье',
};

const DAY_INDEX_TO_KEY = ['sunday', 'monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday'];

const DEFAULT_RULES = {
  max_substitutions_per_day: 2,
  max_substitutions_per_week: 5,
  high_weekly_load_threshold: 24,
  exam_grades: [9, 11],
  critical_subjects: ['Математика', 'Русский язык', 'Физика'],
  flexible_subjects: ['Классный час', 'Проектная деятельность', 'Внеурочка', 'Повторение', 'Самостоятельная работа'],
  related_subjects: {
    'Математика': ['Физика', 'Информатика'],
    'Физика': ['Математика', 'Информатика'],
    'Информатика': ['Математика', 'Физика'],
    'Русский язык': ['Литература', 'История'],
    'Литература': ['Русский язык', 'История'],
    'История': ['Обществознание', 'Русский язык'],
    'Обществознание': ['История'],
    'Химия': ['Биология', 'Физика'],
    'Биология': ['Химия', 'География'],
    'География': ['Биология', 'История'],
    'Английский язык': ['Немецкий язык'],
  },
  max_merge_students: 34,
  green_score_threshold: 65,
  yellow_score_threshold: 35,
  fairness_floor: 1,
};

const LESSON_TYPE_PRIORITY = {
  critical: 3,
  medium: 2,
  flexible: 1,
};

const SUBSTITUTION_TYPE_LABELS = {
  same_subject: 'Тот же предмет',
  related_subject: 'Смежный предмет',
  merge: 'Объединение классов',
  self_study: 'Самостоятельная работа',
  manual: 'Ручное решение',
};

module.exports = {
  DAY_ORDER,
  DAY_NAMES,
  DAY_INDEX_TO_KEY,
  DEFAULT_RULES,
  LESSON_TYPE_PRIORITY,
  SUBSTITUTION_TYPE_LABELS,
};
