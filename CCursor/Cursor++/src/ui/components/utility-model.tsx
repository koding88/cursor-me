import { Icon } from './icons'
import { Modal } from './modal'

/** Current utility model summary + Configure button in the panel header row. */
export function UtilityModel() {
  return (
    <div class="utility-summary">
      <div class="utility-summary-text">
        <span class="utility-model-name" x-text="$store.app.utilityCurrentModelLabel()"></span>
        <span class="utility-model-sub">
          Used for commit messages, branch names, tab titles, prompt hooks and transcript overviews.
        </span>
      </div>
      <span class="utility-source" x-text="$store.app.utilityCurrentSourceLabel()"></span>
      <button
        type="button"
        class="tiny secondary"
        x-on:click="$store.app.openUtilityModel()"
      >
        <Icon name="sliders" size={12} tone="teal" />
        Configure
      </button>
    </div>
  )
}

/** Modal to pick, test and save the model used by unary endpoints. */
export function UtilityModelDialog() {
  return (
    <Modal showExpr="$store.app.utilityModelOpen" title="Utility Model" icon="sliders" tone="teal">
      <div class="field">
        <label for="utility-model-select">Model</label>
        <select
          id="utility-model-select"
          x-model="$store.app.utilityModelEdit"
          x-on:change="$store.app.onUtilityModelChange()"
          x-bind:disabled="$store.app.utilityAnyTestRunning()"
        >
          <option value="">Automatic selection (first enabled non-Claude model)</option>
          <template x-for="c in ($store.app.state?.utilityModel?.candidates || [])" x-bind:key="c.modelId">
            <option
              x-bind:value="c.modelId"
              x-bind:selected="$store.app.utilityModelEdit === c.modelId"
              x-text="$store.app.utilityCandidateLabel(c)"
            >
            </option>
          </template>
        </select>
      </div>

      <div class="utility-resolved" role="status">
        <span class="utility-resolved-label">Currently active</span>
        <strong x-text="$store.app.utilityCurrentModelLabel()"></strong>
        <span class="utility-resolved-src" x-text="'(' + $store.app.utilityCurrentSourceLabel() + ')'"></span>
      </div>

      <div class="utility-tests">
        <div class="utility-tests-head">
          <span class="utility-tests-title">Scenario tests</span>
          <span class="utility-tests-status" role="status" x-text="$store.app.utilityTestStatusText()"></span>
          <button
            type="button"
            class="tiny secondary"
            x-bind:disabled="$store.app.utilityAnyTestRunning() || $store.app.utilityTestTotal() === 0"
            x-bind:aria-busy="$store.app.utilityAnyTestRunning()"
            x-on:click="$store.app.runUtilityModelTests()"
          >
            <Icon name="play" size={11} class="when-idle" />
            <span class="ac-spinner when-busy"></span>
            <span x-text="$store.app.utilityAnyTestRunning() ? 'Testing…' : 'Run all'">Run all</span>
          </button>
        </div>
        <div
          class="utility-progress"
          x-show="$store.app.utilityTestTotal() > 0"
          role="progressbar"
          aria-label="Scenario test progress"
          aria-valuemin="0"
          aria-valuemax="100"
          x-bind:aria-valuenow="$store.app.utilityProgressPercent()"
        >
          <div class="utility-progress-fill" x-bind:style="'transform: scaleX(' + ($store.app.utilityProgressPercent() / 100) + ')'"></div>
        </div>
        <div class="utility-cases">
          <template x-for="c in ($store.app.state?.utilityTestCases || [])" x-bind:key="c.id">
            <div class="utility-case" x-bind:class="'is-' + $store.app.utilityCaseStatus(c.id)">
              <span class="utility-case-mark" aria-hidden="true">
                <span class="ac-spinner when-running"></span>
                <Icon name="check" size={12} tone="green" class="when-passed" />
                <Icon name="warning" size={12} tone="red" class="when-failed" />
                <span class="when-idle"></span>
              </span>
              <div class="utility-case-text">
                <div class="utility-case-head">
                  <span class="utility-case-title" x-text="c.title"></span>
                  <span class="utility-case-state" x-text="$store.app.utilityCaseStatus(c.id) === 'queued' ? 'Queued' : $store.app.utilityCaseStatus(c.id) === 'running' ? 'Running…' : $store.app.utilityCaseStatus(c.id) === 'passed' ? 'Passed' : $store.app.utilityCaseStatus(c.id) === 'failed' ? 'Failed' : 'Not tested'"></span>
                </div>
                <span class="utility-case-desc" x-text="c.description"></span>
                <span
                  class="utility-case-detail"
                  x-show="!!$store.app.utilityCaseDetail(c.id)"
                  x-text="$store.app.utilityCaseDetail(c.id)"
                >
                </span>
              </div>
              <button
                type="button"
                class="tiny secondary utility-case-test"
                x-bind:disabled="$store.app.utilityAnyTestRunning()"
                x-on:click="$store.app.runUtilityCase(c.id)"
              >
                <span x-text="$store.app.utilityCaseStatus(c.id) === 'running' ? 'Testing…' : ($store.app.utilityCaseStatus(c.id) === 'passed' || $store.app.utilityCaseStatus(c.id) === 'failed' ? 'Retest' : 'Test')"></span>
              </button>
            </div>
          </template>
        </div>
      </div>

      <div class="search-dialog-actions utility-dialog-actions">
        <span
          class="utility-save-hint"
          x-bind:class="{ 'is-ready': $store.app.utilityAllTestsPassed() }"
          x-text="$store.app.utilitySaveHint()"
        >
        </span>
        <button
          type="button"
          x-bind:disabled="$store.app.utilitySaving || !$store.app.utilityAllTestsPassed()"
          x-bind:title="!$store.app.utilityAllTestsPassed() ? 'All scenario tests must pass before saving' : ''"
          x-on:click="$store.app.saveUtilityModel()"
        >
          <span class="ac-spinner when-busy" x-show="$store.app.utilitySaving"></span>
          <span class="when-idle" x-show="!$store.app.utilitySaving"><Icon name="check" size={13} /></span>
          <span x-text="$store.app.utilitySaving ? 'Saving…' : 'Save'">Save</span>
        </button>
        <button
          type="button"
          class="secondary"
          x-bind:disabled="$store.app.utilitySaving || $store.app.utilityAnyTestRunning() || $store.app.state?.utilityModel?.source !== 'configured'"
          x-on:click="$store.app.clearUtilityModel()"
        >
          Use automatic
        </button>
        <button type="button" class="ghost" x-bind:disabled="$store.app.utilityAnyTestRunning()" x-on:click="$store.app.utilityModelOpen = false">
          <Icon name="close" size={13} />
          Cancel
        </button>
      </div>
    </Modal>
  )
}
