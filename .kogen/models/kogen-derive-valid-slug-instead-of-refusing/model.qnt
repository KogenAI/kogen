module slug_identity {
  var a: int
  var b: int
  var original: int
  var continued: int

  action init = all { a' = 0, b' = 0, original' = 0, continued' = 0 }
  action reserveA = {
    nondet candidate = Set(1, 2, 3).oneOf()
    all { a == 0, candidate != b, a' = candidate, b' = b, original' = original, continued' = continued }
  }
  action reserveB = {
    nondet candidate = Set(1, 2, 3).oneOf()
    all { b == 0, candidate != a, b' = candidate, a' = a, original' = original, continued' = continued }
  }
  action lookupA = all { a != 0, original' = a, continued' = a, a' = a, b' = b }
  action lookupB = all { b != 0, original' = b, continued' = b, a' = a, b' = b }
  action rejectMalformed = all { a' = a, b' = b, original' = original, continued' = continued }
  action step = any { reserveA, reserveB, lookupA, lookupB, rejectMalformed }
  val Unique = a == 0 or b == 0 or a != b
  val ContinuationIdentity = original == continued
}
