export interface StateConfig<TState extends string, TContext> {
  onEnter?(context: TContext): void;
  onUpdate?(context: TContext, dt: number): TState | void;
  onExit?(context: TContext): void;
}

/**
 * Deterministic finite state machine driving Bot AI and lifecycle transitions.
 */
export class StateMachine<TState extends string, TContext> {
  private readonly states: Readonly<Record<TState, StateConfig<TState, TContext>>>;
  private state: TState;
  private timeInStateSec = 0;

  constructor(
    initialState: TState,
    states: Readonly<Record<TState, StateConfig<TState, TContext>>>,
    context?: TContext,
  ) {
    this.state = initialState;
    this.states = states;
    if (context !== undefined) {
      this.states[initialState].onEnter?.(context);
    }
  }

  get currentState(): TState {
    return this.state;
  }

  get timeInState(): number {
    return this.timeInStateSec;
  }

  transitionTo(nextState: TState, context: TContext): void {
    if (nextState === this.state) {
      return;
    }
    this.states[this.state].onExit?.(context);
    this.state = nextState;
    this.timeInStateSec = 0;
    this.states[nextState].onEnter?.(context);
  }

  update(context: TContext, dt: number): void {
    this.timeInStateSec += dt;
    const requested = this.states[this.state].onUpdate?.(context, dt);
    if (requested !== undefined && requested !== this.state) {
      this.transitionTo(requested, context);
    }
  }
}
