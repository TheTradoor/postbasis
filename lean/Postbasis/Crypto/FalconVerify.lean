import Postbasis.Crypto.Shake256
import Postbasis.Crypto.FalconCodec

/-! Native reference verifier for the existing Postbasis Falcon-512 padded profile.
    Exact integer arithmetic and direct negacyclic multiplication, not an sBPF implementation. -/
namespace Postbasis.Crypto

def falconQ : Nat := 12289
def falconNormBound : Nat := 34034726

inductive VerifyError where
  | publicKey (reason : DecodeError)
  | signature (reason : DecodeError)
  | nonceLength | samplingBudget | polynomialInput
  deriving Repr, BEq

def VerifyError.label : VerifyError → String
  | .publicKey e => "public-key/" ++ e.label
  | .signature e => "signature/" ++ e.label
  | .nonceLength => "nonce-length"
  | .samplingBudget => "sampling-budget"
  | .polynomialInput => "polynomial-input"

/-- Falcon's big-endian 16-bit rejection-sampling rule. -/
def sampleCandidate (word : Nat) : Option Nat :=
  if word < 5*falconQ then some (word % falconQ) else none

/-- Sample exactly 512 residues from SHAKE256(nonce || message).
    Budget exhaustion is a resource error, never an invalid-signature verdict.
    The explicit budget keeps the function total without assuming XOF termination. -/
def hashToPoint (nonce message : ByteArray) (maxCandidates : Nat := 4096) :
    Except VerifyError (Array Nat) := do
  if nonce.size != 40 then throw .nonceLength
  let mut stream := shakeStart (nonce ++ message)
  let mut point := #[]
  for _ in [:maxCandidates] do
    let (pair, next) := shakeRead stream 2
    stream := next
    let word := pair[0]!.toNat*256 + pair[1]!.toNat
    if let some value := sampleCandidate word then
      point := point.push value
      if point.size == 512 then return point
  throw .samplingBudget

/-- h*s2 in Z_q[x]/(x^512+1). All accumulation uses unbounded signed integers.
    Canonical residues and signed coefficient bounds are checked at the boundary. -/
def multiplyNegacyclic (h : Array Nat) (s2 : Array Int) : Except VerifyError (Array Nat) := do
  if h.size != 512 || s2.size != 512 || h.any (· >= falconQ) ||
      s2.any (fun x => x.natAbs > 2047) then throw .polynomialInput
  let mut sums : Array Int := Array.replicate 512 0
  for i in [:512] do
    for j in [:512] do
      let product := Int.ofNat h[i]! * s2[j]!
      let k := (i+j)%512
      sums := sums.set! k (sums[k]! + if i+j < 512 then product else -product)
  return sums.map (fun x => (x % Int.ofNat falconQ).toNat)

/-- Canonical residue to the centered representative [-6144, 6144]. -/
def centerResidue (r : Nat) : Int :=
  let v := r % falconQ
  if v <= 6144 then Int.ofNat v else Int.ofNat v - Int.ofNat falconQ

/-- Squared Euclidean norm with arbitrary-precision natural accumulation. -/
def squaredNorm (s1 s2 : Array Int) : Nat :=
  (s1 ++ s2).foldl (fun total x => total + x.natAbs*x.natAbs) 0

def normAccepts (s1 s2 : Array Int) : Bool :=
  s1.size == 512 && s2.size == 512 &&
  !(s1.any (fun x => x.natAbs > 6144)) && !(s2.any (fun x => x.natAbs > 2047)) &&
  squaredNorm s1 s2 <= falconNormBound

structure Verification where
  accepted : Bool
  normSquared : Nat

/-- Verify the complete padded Falcon-512 wire profile using native Lean only.
    Errors retain malformed-input versus resource-exhaustion distinctions. -/
def verifyFalcon (publicKey signature message : ByteArray) (maxCandidates : Nat := 4096) :
    Except VerifyError Verification := do
  let h ← (decodePublicKey publicKey).mapError VerifyError.publicKey
  let signature ← (decodePaddedSignature signature).mapError VerifyError.signature
  let c ← hashToPoint signature.nonce message maxCandidates
  let product ← multiplyNegacyclic h signature.coefficients
  let s1 := (Array.range 512).map (fun i =>
    centerResidue ((c[i]! + falconQ - product[i]!) % falconQ))
  return ⟨normAccepts s1 signature.coefficients, squaredNorm s1 signature.coefficients⟩

end Postbasis.Crypto
