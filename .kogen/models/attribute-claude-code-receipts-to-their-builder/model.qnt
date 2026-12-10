module receipt_ownership {
  val Builders = Set(0, 1)
  var started: Set[int]
  var finished: Set[int]
  var selected: int
  var captured: int -> int
  var receipts: int -> int

  action init = all {
    started' = Set(), finished' = Set(), selected' = 0,
    captured' = Map(0 -> -1, 1 -> -1), receipts' = Map(0 -> -1, 1 -> -1)
  }
  action start = {
    nondet b = Builders.oneOf()
    all { not(started.contains(b)), started' = started.union(Set(b)),
      captured' = captured.set(b, selected), finished' = finished,
      selected' = selected, receipts' = receipts }
  }
  action changeRuntime = all {
    selected' = 1 - selected, started' = started, finished' = finished,
    captured' = captured, receipts' = receipts
  }
  action finish = {
    nondet b = Builders.oneOf()
    all { started.contains(b), not(finished.contains(b)),
      finished' = finished.union(Set(b)), receipts' = receipts.set(b, captured.get(b)),
      selected' = selected, started' = started, captured' = captured }
  }
  action step = any { start, changeRuntime, finish }
  val OwnIdentity = finished.forall(b => receipts.get(b) == captured.get(b))
  val UnfinishedUntouched = Builders.exclude(finished).forall(b => receipts.get(b) == -1)
}
