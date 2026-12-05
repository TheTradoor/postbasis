import LeanSVM.Compiler.CompileProofs

namespace Postbasis.PdaBindingProofs
open LeanSVM LeanSVM.Compiler LeanSVM.Compiler.CompileProofs

theorem five_runtime_arguments :
    hardwareIntrinsicRuntimeArity? ``LeanSVM.sysTryFindProgramAddress = some 5 := rfl

/-- The compiler's syscall semantics use the same PDA model, with all five
arguments in ABI order. This is a model binding, not a proof of Agave itself. -/
theorem syscall_model_binding (seeds count program address bump : UInt64)
    (memory : UInt64 → UInt8) (metadata : SvmMeta) :
    solanaSyscallSem.call "sol_try_find_program_address"
      (seeds, count, program, address, bump) memory metadata =
      match sysTryFindProgramAddress seeds count program address bump
          (SvmState.ofMemMeta memory metadata) with
      | .ok rc state => some (rc, state.mem, state.toMeta)
      | .err _ _ => none := rfl

end Postbasis.PdaBindingProofs
