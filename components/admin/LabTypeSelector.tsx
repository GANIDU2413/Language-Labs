'use client'

import Link from 'next/link'

interface LabTypeOption {
  id: string
  name: string
}

interface LabTypeSelectorProps {
  labTypes: LabTypeOption[]
  applyToAll: boolean
  selectedIds: string[]
  onChange: (next: { applyToAll: boolean; selectedIds: string[] }) => void
  label?: string
  required?: boolean
  error?: string
  allowAllOption?: boolean
  emptyMessage?: string
}

export default function LabTypeSelector({
  labTypes,
  applyToAll,
  selectedIds,
  onChange,
  label = 'Lab Type',
  required = true,
  error,
  allowAllOption = true,
  emptyMessage,
}: LabTypeSelectorProps) {
  function toggleAll(checked: boolean) {
    if (!allowAllOption) return
    if (checked) {
      onChange({ applyToAll: true, selectedIds: [] })
    } else {
      onChange({ applyToAll: false, selectedIds })
    }
  }

  function toggleType(id: string) {
    const exists = selectedIds.includes(id)
    const nextIds = exists
      ? selectedIds.filter((x) => x !== id)
      : [...selectedIds, id]
    onChange({ applyToAll: false, selectedIds: nextIds })
  }

  return (
    <div className="flex flex-col gap-2">
      <span className="text-sm font-medium text-deep-blue">
        {label} {required && <span className="text-seat-reserved">*</span>}
      </span>

      <div className="rounded-lab border border-gray-300 bg-lab-white p-3">
        {allowAllOption && (
          <label className="flex cursor-pointer items-start gap-2.5">
            <input
              type="checkbox"
              checked={applyToAll}
              onChange={(e) => toggleAll(e.target.checked)}
              className="mt-0.5 h-4 w-4 accent-electric-blue"
            />
            <div>
              <span className="text-sm font-semibold text-deep-blue">
                All Lab Types
              </span>
              <p className="text-xs text-gray-500">
                Applies to every existing Lab Type and any Lab Types created in the future.
              </p>
            </div>
          </label>
        )}

        {labTypes.length === 0 ? (
          <p
            className={`text-xs text-gray-500 ${
              allowAllOption ? 'mt-3 border-t border-blue-light pt-2' : ''
            }`}
          >
            {emptyMessage ? (
              emptyMessage
            ) : (
              <>
                No specific Lab Types created yet.{' '}
                <Link
                  href="/admin/lab-types"
                  className="font-semibold text-electric-blue hover:underline"
                >
                  Create Lab Types →
                </Link>
              </>
            )}
          </p>
        ) : (
          <div
            className={
              allowAllOption ? 'mt-3 border-t border-blue-light pt-3' : ''
            }
          >
            <p className="mb-2 text-xs font-medium text-gray-500">
              {allowAllOption
                ? 'Or choose one or more specific Lab Types:'
                : 'Choose Lab Type(s) from your selected labs:'}
            </p>
            <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
              {labTypes.map((lt) => {
                const checked = !applyToAll && selectedIds.includes(lt.id)
                return (
                  <label
                    key={lt.id}
                    className={`flex cursor-pointer items-center gap-2 rounded-lab border px-3 py-2 text-sm transition-colors ${
                      checked
                        ? 'border-electric-blue bg-blue-light/50 font-medium text-deep-blue'
                        : 'border-gray-200 text-gray-700 hover:border-electric-blue/50'
                    }`}
                  >
                    <input
                      type="checkbox"
                      checked={checked}
                      onChange={() => toggleType(lt.id)}
                      className="h-4 w-4 accent-electric-blue"
                    />
                    <span className="truncate">{lt.name}</span>
                  </label>
                )
              })}
            </div>
          </div>
        )}
      </div>

      {error && <p className="text-sm text-seat-reserved">{error}</p>}
    </div>
  )
}
