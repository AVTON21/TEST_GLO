function pushReason(collection, label, points, extra = {}) {
  collection.push({ label, points, ...extra });
}

function scoreCandidate(candidate, lessonContext, rules) {
  const quality = [];
  const cost = [];
  const risk = [];
  const riskFlags = [...(candidate.riskFlags || [])];

  if (candidate.slotAvailable) pushReason(quality, 'Свободен без конфликта', 20);
  if (candidate.sameSubject) pushReason(quality, 'Тот же предмет', 40);
  if (candidate.sameClass) pushReason(quality, 'Уже ведет этот класс', 20);
  if (candidate.sameParallel) pushReason(quality, 'Работает с той же параллелью', 15);
  if (candidate.hasWindow) pushReason(quality, 'Есть окно в этот слот', 12);
  if (candidate.sameRoom) pushReason(quality, 'Подходит кабинет без переноса', 10);
  if (candidate.fewRecentSubstitutions) pushReason(quality, 'Низкая нагрузка по заменам за неделю', 8);
  if (candidate.sameBuilding) pushReason(quality, 'Тот же корпус или этаж', 6);
  if (lessonContext.criticality === 'flexible') pushReason(quality, 'Урок допускает гибкую замену', 5);

  if ((candidate.lessonNumber || lessonContext.lesson_number) >= 7) {
    pushReason(cost, 'Поздний урок подряд', 25);
    riskFlags.push('late_day_slot');
  }

  if (candidate.highWeeklyLoad) {
    pushReason(cost, 'Высокая недельная нагрузка', 20);
    riskFlags.push('high_weekly_load');
  }

  if (candidate.highDailyLoad) {
    pushReason(cost, 'Большая нагрузка в этот день', 20);
    riskFlags.push('high_daily_load');
  }

  if ((candidate.recentSubstitutions || 0) >= 3) {
    pushReason(cost, 'Много замен за последние 7 дней', 15);
    riskFlags.push('recent_substitution_overload');
  }

  if (candidate.qualificationType === 'related') {
    pushReason(cost, 'Только смежный предмет', 15);
    riskFlags.push('related_subject_only');
  }

  if (candidate.inconvenientSlot) {
    pushReason(cost, 'Неудобный слот или перегруз по времени', 10);
    riskFlags.push('inconvenient_slot');
  }

  if (candidate.createsChain) {
    pushReason(risk, 'Создает цепочку изменений', 30);
    riskFlags.push('chain_changes');
  }

  if (lessonContext.criticality === 'critical' && candidate.qualificationType !== 'direct') {
    pushReason(risk, 'Критичный урок с ослабленным соответствием', 50);
    riskFlags.push('critical_lesson_weaker_match');
  }

  if (candidate.type === 'merge') {
    pushReason(risk, 'Объединение классов требует контроля по вместимости', 18);
    riskFlags.push('merge_flow');
  }

  if (candidate.type === 'self_study') {
    pushReason(risk, 'Самостоятельная работа требует контроля администратора', 22);
    riskFlags.push('self_study_fallback');
  }

  if (candidate.type === 'manual') {
    pushReason(risk, 'Автоматическая замена не найдена', 35);
    riskFlags.push('manual_decision_required');
  }

  const qualityScore = quality.reduce((sum, item) => sum + item.points, 0);
  const costScore = cost.reduce((sum, item) => sum + item.points, 0);
  const riskScore = risk.reduce((sum, item) => sum + item.points, 0);
  const fairnessPenalty = Number((candidate.fairnessRatio || 0).toFixed(2));
  const finalScore = Number((qualityScore - costScore - riskScore - fairnessPenalty).toFixed(2));

  return {
    qualityScore,
    costScore,
    riskScore,
    fairnessPenalty,
    finalScore,
    quality,
    cost,
    risk,
    riskFlags: [...new Set(riskFlags)],
    reliability: finalScore >= rules.green_score_threshold
      ? 'green'
      : finalScore >= rules.yellow_score_threshold
      ? 'yellow'
      : 'red',
  };
}

module.exports = {
  scoreCandidate,
};
