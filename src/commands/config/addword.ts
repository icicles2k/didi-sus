import type { Args, Command } from '@sapphire/framework';
import type { Message } from 'discord.js';
import { normalizeWord, validateWord, wordFilter } from '../../lib/automod/wordFilter';
import { userError } from '../../lib/errors/userError';
import { LifeguardCommand } from '../../lib/structures/LifeguardCommand';
import { noop } from '../../lib/utils/common';
import { sendTemporary } from '../../lib/utils/embeds';

export class AddWordCommand extends LifeguardCommand {
  public constructor(context: Command.LoaderContext) {
    super(context, {
      name: 'addword',
      description:
        'Adds a word or phrase to the automod filter. By default messages with it are deleted and the author is warned. With --severe the author is muted straight away.',
      category: 'config',
      ownerOnly: true,
      flags: ['severe'],
      usage: 'addword [word: String] [--severe]',
      examples: ['addword badword', 'addword another bad phrase --severe']
    });
  }

  public override async messageRun(message: Message<true>, args: Args) {
    const severe = args.getFlags('severe');

    const input = await args.restResult('string');
    if (input.isErr()) throw userError('You must provide a word or phrase to add.');

    const word = normalizeWord(input.unwrap());
    const problem = validateWord(word);
    if (problem) throw userError(problem);

    // The command message contains the word, so remove it right away.
    await message.delete().catch(noop);

    const severity = severe ? 'SEVERE' : 'FILTERED';
    const result = await wordFilter.add(word, severity, message.author.id);

    if (result.status === 'exists') {
      throw userError(`||${word}|| is already on the ${result.severity === 'SEVERE' ? 'severe' : 'filtered'} list.`);
    }

    await sendTemporary(
      message,
      `Added ||${word}|| to the ${severe ? 'severe (instant mute)' : 'filtered (warn)'} list.`,
      5000
    );
  }
}
